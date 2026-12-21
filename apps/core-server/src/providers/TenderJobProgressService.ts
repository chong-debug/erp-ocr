import type { TenderJobQuery, TenderJobPagesResult, TenderRerunBody } from '@erp-ocr/contract/core';
import { DraftContractualLocationRepository, TenderJobProgressRepository } from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import type {
  DraftContractualLocation,
  JobProgress,
  TenderJobAction,
  TenderJobModels,
  TenderJobProgressResult,
} from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import type { FileInfo } from '@jig-software/trest-core';
import { ObjectId } from 'bson';
import type { ClientSession, MongoClient } from 'mongodb';

import { openTender, tenderExtractionTask } from '../jobs/tenderExtraction';
import { LOW_TEXT_LENGTH } from '../tender/tenderAi';
import { applyKeywords, discoverPages } from '../tender/tenderTable';
import { ContractualLocationProvider } from './ContractualLocationProvider';
import { JobService } from './JobService';
import { ServiceContractProvider } from './ServiceContractProvider';
import { TenderAiService } from './TenderAiService';
import { TenderKeywordService } from './TenderKeywordService';
import { TenderTemplateService } from './TenderTemplateService';
import { UserFileProvider } from './UserFileProvider';

const MAX_TENDER_FILES = 10;
const MAX_LISTED_JOBS = 50;

function toProgressResult(job: JobProgress): TenderJobProgressResult {
  return {
    contractId: job.contractId,
    currentPhase: job.currentPhase,
    documentName: job.documentName,
    errorMessage: job.errorMessage,
    jobId: job.jobId,
    pagesProcessed: job.pagesProcessed,
    status: job.status,
    totalPages: job.totalPages,
    files: job.files,
    result: job.result,
    action: job.action,
    models: job.models,
    modelFallback: job.modelFallback,
    rerunOf: job.rerunOf,
    config: job.config,
    selectedPages: job.selectedPages,
    adoptedAt: job.adoptedAt,
    createdAt: job.createdAt,
  };
}

/**
 * The life of a tender job, in order:
 *
 * 1. `submit` stores the PDFs and queues `tender.extract.v1`; the core worker's `TenderExtractionHandler` then reads
 *    them and writes draft locations (`queued` → `processing` → `done` or `failed`). `rerunJob` queues a paid re-run
 *    of a finished job as a new job on the same files.
 * 2. `listJobs` / `getJobProgress` report progress; `resumeJob` queues a failed job again. A job whose extraction
 *    model gave no answer offers its discovery model instead, which `approveModelFallback` accepts.
 * 3. `getJobDraftLocations` / `patchJobDraftLocations` review and correct the drafts.
 * 4. `adoptJobDraftLocations` makes the drafts the contract's locations, which are then confirmed through
 *    `ContractualLocationProvider.confirm`.
 * 5. `deleteJobProgress` removes a job with its drafts and uploads.
 */
export class TenderJobProgressService {
  @Inject() declare private jobService: JobService;
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private contractualLocationProvider: ContractualLocationProvider;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private tenderAiService: TenderAiService;
  @Inject() declare private tenderKeywordService: TenderKeywordService;
  @Inject() declare private tenderTemplateService: TenderTemplateService;
  @Inject() declare private tenderJobProgressRepository: TenderJobProgressRepository;
  @Inject() declare private draftContractualLocationRepository: DraftContractualLocationRepository;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;

  /**
   * Store the PDFs, then record the job and its enqueue intent in one transaction so neither exists alone. Uploads
   * take `parse` or `ai`; the command line passes `queue: false` and runs the job itself, with
   * `models` replacing the shared choices. The job keeps the keyword list as it is now. `autoExtract`, chosen at
   * upload, makes a `parse` job paid: it needs its models like any paid job.
   */
  async submit(
    contractId: ObjectId,
    uploads: readonly FileInfo[],
    action: TenderJobAction,
    submittedBy: ObjectId,
    {
      queue = true,
      models: overrides,
      autoExtract = false,
    }: { queue?: boolean; models?: Partial<TenderJobModels>; autoExtract?: boolean } = {},
  ) {
    await this.serviceContractProvider.findOneOrFail(contractId);
    if (!uploads.length) throw badRequest('Choose at least one tender PDF.');
    if (uploads.length > MAX_TENDER_FILES) throw badRequest(`Upload at most ${MAX_TENDER_FILES} tender PDFs at once.`);
    const config = await this.tenderKeywordService.config(autoExtract && action === 'parse');
    // Check the models before storing anything, so a refused paid upload leaves no files behind.
    const models = await this.tenderAiService.modelsFor(action, overrides, { autoExtract: config.autoExtract });
    const files = await this.userFileProvider.storePdfs(uploads, 'AttachmentFile', submittedBy);
    const jobId = new ObjectId().toHexString();
    await this.transact(async (session) => {
      await this.tenderJobProgressRepository.create(
        {
          ...this.queuedJob(contractId, jobId, submittedBy),
          documentName: files.map((file) => file.filename).join(', '),
          files: files.map((file) => file._id),
          action,
          models,
          rerunOf: null,
          config,
          selectedPages: null,
        },
        { session },
      );
      if (queue) await this.enqueue(jobId, session);
    });
    return { jobId };
  }

  /**
   * Queue a re-run of a finished job as a new job on the same files, so the earlier job's drafts and any corrections
   * to them stay. The re-run takes the current keywords and templates, so a changed keyword or a learned template
   * applies. It reads the pages the earlier job was given, or `pages`. A `parse` re-run is free: auto-extract applies
   * to uploads only.
   *
   * A paid re-run uses the earlier job's models where it had them, then the shared settings, then the first listed
   * model. Learning again reuses the drafts and model answers of the earlier run, so only new steps are paid for.
   * As in the PoC, `direct` is allowed only after a job classified a page as not a table.
   */
  async rerunJob(jobId: string, { action, pages }: TenderRerunBody, submittedBy: ObjectId) {
    const earlier = await this.findOneOrFail(jobId);
    if (earlier.status !== 'done') throw conflict('Only finished tender jobs can be re-run.');
    if (action === 'direct' && !earlier.result?.nonTablePages.length) {
      throw badRequest('Learn the structure first: direct extraction reads only pages classified as not a table.');
    }
    if (pages && action === 'ai') throw badRequest('Full AI extraction finds its own pages; choose pages with parse.');
    const config = await this.tenderKeywordService.config(false);
    const models = await this.tenderAiService.modelsFor(
      action,
      {
        ...(earlier.models.discovery && { discovery: earlier.models.discovery }),
        ...(earlier.models.extraction && { extraction: earlier.models.extraction }),
      },
      { firstListed: true },
    );
    const rerunId = new ObjectId().toHexString();
    await this.transact(async (session) => {
      await this.tenderJobProgressRepository.create(
        {
          ...this.queuedJob(earlier.contractId, rerunId, submittedBy),
          documentName: earlier.documentName,
          files: earlier.files,
          action,
          models,
          rerunOf: earlier.jobId,
          config,
          selectedPages: action === 'ai' ? null : (pages ?? earlier.selectedPages),
        },
        { session },
      );
      await this.enqueue(rerunId, session);
    });
    return { jobId: rerunId };
  }

  /**
   * Keyword discovery over a job's files with the current keywords and the contract's templates: which pages would be
   * read and why, for choosing pages before a re-run.
   */
  async getJobPages(jobId: string): Promise<TenderJobPagesResult> {
    const job = await this.findOneOrFail(jobId);
    const config = await this.tenderKeywordService.config(false);
    const templates = applyKeywords(await this.tenderTemplateService.usable(job.contractId), config.keywords);
    const tender = await openTender(this.userFileProvider, job.files, AbortSignal.timeout(60_000));
    try {
      return {
        indexedPages: tender.pages.length,
        lowTextPages: tender.pages.filter((p) => p.text.trim().length < LOW_TEXT_LENGTH).map((p) => p.page),
        pages: discoverPages(tender.pages, templates, config),
      };
    } finally {
      await tender.close();
    }
  }

  /**
   * Like saferp, every job that is not `done` is listed as in progress, except failed paid jobs: they are listed
   * with the finished jobs, where their outcome and cost are reviewed and they can be resumed.
   */
  async listJobs({ type, contractId }: TenderJobQuery) {
    const failedPaid = { status: 'failed' as const, 'models.extraction': { $ne: null } };
    const jobs = await this.tenderJobProgressRepository.find(
      {
        ...(contractId && { contractId }),
        ...(type === 'done'
          ? { $or: [{ status: 'done' as const }, failedPaid] }
          : { status: { $ne: 'done' as const }, $nor: [failedPaid] }),
      },
      { sort: { createdAt: -1, _id: -1 }, limit: MAX_LISTED_JOBS },
    );
    return jobs.map(toProgressResult);
  }

  async getJobProgress(jobId: string) {
    return toProgressResult(await this.findOneOrFail(jobId));
  }

  async resumeJob(jobId: string) {
    const job = await this.findOneOrFail(jobId);
    if (job.status !== 'failed') throw conflict('Only failed tender jobs can be resumed.');
    // Resuming with the same models declines a pending fallback; an approved one is kept as a record.
    const modelFallback = job.modelFallback?.approvedAt ? job.modelFallback : null;
    return this.requeue({ ...job, modelFallback });
  }

  /**
   * Approve a pending fallback: the job runs again with its discovery model as the extraction model. Answers already
   * received are reused from the response cache, so only the steps not yet answered are paid for.
   */
  async approveModelFallback(jobId: string) {
    const job = await this.findOneOrFail(jobId);
    const fallback = job.modelFallback;
    if (job.status !== 'failed' || !fallback || fallback.approvedAt) {
      throw conflict('This tender job has no model fallback waiting for approval.');
    }
    return this.requeue({
      ...job,
      models: { ...job.models, extraction: fallback.to },
      modelFallback: { ...fallback, approvedAt: new Date() },
    });
  }

  private requeue(job: JobProgress) {
    return this.transact(async (session) => {
      const queued = await this.tenderJobProgressRepository.persist(
        { ...job, status: 'queued', currentPhase: 'Queued', errorMessage: null },
        { session },
      );
      await this.enqueue(job.jobId, session);
      return toProgressResult(queued);
    });
  }

  async getJobDraftLocations(jobId: string) {
    await this.findOneOrFail(jobId);
    return { locations: await this.drafts(jobId) };
  }

  /**
   * Apply corrections. Identity, job, contract, source and geocoding fields cannot change. Unlike saferp, the code
   * and name can: saferp's dashboard sent corrected names with its client-side upload, while here adoption reads the
   * stored drafts.
   */
  async patchJobDraftLocations(jobId: string, incoming: readonly DraftContractualLocation[]) {
    await this.findOneOrFail(jobId);
    const locations: DraftContractualLocation[] = [];
    for (const patch of incoming) {
      const existing = await this.draftContractualLocationRepository.findOne({ _id: patch._id, ocrJobId: jobId });
      if (!existing) throw notFound('draft location', patch._id.toHexString());
      const {
        contractualCode,
        contractualName,
        department,
        region,
        district,
        category,
        address,
        geoAddress,
        geometry,
      } = patch;
      locations.push(
        await this.draftContractualLocationRepository.persist({
          ...existing,
          contractualCode,
          contractualName,
          department,
          region,
          district,
          category,
          address,
          geoAddress,
          geometry,
        }),
      );
    }
    return { locations };
  }

  /** Make a finished job's drafts the contract's location list and mark the job as adopted. */
  async adoptJobDraftLocations(jobId: string) {
    const job = await this.findOneOrFail(jobId);
    if (job.status !== 'done') throw conflict('Only finished tender jobs can be adopted.');
    const drafts = await this.drafts(jobId);
    if (!drafts.length) throw badRequest('This tender job extracted no locations.');
    await this.transact(async (session) => {
      await this.contractualLocationProvider.replaceWithDrafts(job.contractId, drafts, session);
      await this.tenderJobProgressRepository.persist({ ...job, adoptedAt: new Date() }, { session });
    });
    return { locations: await this.contractualLocationProvider.find(job.contractId) };
  }

  /** Remove the job, its drafts and the uploads no other job uses; adopted contract locations stay. */
  async deleteJobProgress(jobId: string) {
    const job = await this.findOneOrFail(jobId);
    if (job.status === 'processing') throw conflict('Wait for the tender job to finish before deleting it.');
    await this.transact(async (session) => {
      await this.draftContractualLocationRepository.deleteMany({ ocrJobId: jobId }, { session });
      await this.tenderJobProgressRepository.deleteOne({ jobId }, { session });
    });
    // Re-runs share their files with the job they started from.
    const shared = await this.tenderJobProgressRepository.find(
      { files: { $in: job.files } },
      { projection: { files: 1 } },
    );
    const inUse = new Set(shared.flatMap((other) => other.files.map((file) => file.toHexString())));
    const unused = job.files.filter((file) => !inUse.has(file.toHexString()));
    if (unused.length) await this.userFileProvider.deleteMany(unused);
    return { success: true };
  }

  private async findOneOrFail(jobId: string) {
    const job = await this.tenderJobProgressRepository.findOne({ jobId });
    if (!job) throw notFound('tender job', jobId);
    return job;
  }

  /** The fields every new job starts with. */
  private queuedJob(contractId: ObjectId, jobId: string, submittedBy: ObjectId) {
    return {
      contractId,
      jobId,
      status: 'queued' as const,
      currentPhase: 'Queued',
      errorMessage: null,
      pagesProcessed: 0,
      totalPages: 0,
      result: null,
      modelFallback: null,
      adoptedAt: null,
      submittedBy,
    };
  }

  private drafts(jobId: string) {
    return this.draftContractualLocationRepository.find({ ocrJobId: jobId }, { sort: { _id: 1 } });
  }

  /** Write the outbox record the core worker turns into a `tender.extract.v1` run; see `jobs/tenderExtraction.ts`. */
  private async enqueue(jobId: string, session: ClientSession) {
    const jobs = await this.jobService.get();
    await jobs.enqueueInTransaction(tenderExtractionTask, { jobId }, session);
  }

  private transact<T>(action: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) => session.withTransaction(() => action(session)));
  }
}
