import type { TenderJobListQuery } from '@erp-ocr/contract/core';
import { DraftContractualLocationRepository, TenderJobProgressRepository } from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import type { DraftContractualLocation, JobProgress, TenderJobProgressResult } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import type { FileInfo } from '@jig-software/trest-core';
import { ObjectId } from 'bson';
import type { ClientSession, MongoClient } from 'mongodb';

import { tenderExtractionTask } from '../jobs/tenderExtraction';
import { ContractualLocationProvider } from './ContractualLocationProvider';
import { JobService } from './JobService';
import { ServiceContractProvider } from './ServiceContractProvider';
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
    adoptedAt: job.adoptedAt,
    createdAt: job.createdAt,
  };
}

/**
 * The life of a tender job, in order:
 *
 * 1. `submit` stores the PDFs and queues `tender.extract.v1`; the core worker's `TenderExtractionHandler` then reads
 *    them and writes draft locations (`queued` → `processing` → `done` or `failed`).
 * 2. `listJobs` / `getJobProgress` report progress; `resumeJob` queues a failed job again.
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
  @Inject() declare private tenderJobProgressRepo: TenderJobProgressRepository;
  @Inject() declare private draftContractualLocationRepo: DraftContractualLocationRepository;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;

  /** Store the PDFs, then record the job and its enqueue intent in one transaction so neither exists alone. */
  async submit(contractId: ObjectId, uploads: readonly FileInfo[], submittedBy: ObjectId) {
    await this.serviceContractProvider.findOneOrFail(contractId);
    if (!uploads.length) throw badRequest('Choose at least one tender PDF.');
    if (uploads.length > MAX_TENDER_FILES) throw badRequest(`Upload at most ${MAX_TENDER_FILES} tender PDFs at once.`);
    const files = await this.userFileProvider.storePdfs(uploads, 'TenderDocument', submittedBy);
    const jobId = new ObjectId().toHexString();
    await this.transact(async (session) => {
      await this.tenderJobProgressRepo.create(
        {
          contractId,
          jobId,
          status: 'queued',
          currentPhase: 'Queued',
          documentName: files.map((file) => file.filename).join(', '),
          errorMessage: null,
          pagesProcessed: 0,
          totalPages: 0,
          files: files.map((file) => file._id),
          result: null,
          adoptedAt: null,
          submittedBy,
        },
        { session },
      );
      await this.enqueue(jobId, session);
    });
    return { jobId };
  }

  /** Like saferp, every job that is not `done`, failed ones included, is listed as in progress. */
  async listJobs({ type, contractId }: TenderJobListQuery) {
    const jobs = await this.tenderJobProgressRepo.find(
      { ...(contractId && { contractId }), status: type === 'done' ? 'done' : { $ne: 'done' } },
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
    return this.transact(async (session) => {
      const queued = await this.tenderJobProgressRepo.persist(
        { ...job, status: 'queued', currentPhase: 'Queued', errorMessage: null },
        { session },
      );
      await this.enqueue(jobId, session);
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
      const existing = await this.draftContractualLocationRepo.findOne({ _id: patch._id, ocrJobId: jobId });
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
        await this.draftContractualLocationRepo.persist({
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
      await this.tenderJobProgressRepo.persist({ ...job, adoptedAt: new Date() }, { session });
    });
    return { locations: await this.contractualLocationProvider.find(job.contractId) };
  }

  /** Remove the job, its drafts and its uploads; adopted contract locations stay. */
  async deleteJobProgress(jobId: string) {
    const job = await this.findOneOrFail(jobId);
    if (job.status === 'processing') throw conflict('Wait for the tender job to finish before deleting it.');
    await this.transact(async (session) => {
      await this.draftContractualLocationRepo.deleteMany({ ocrJobId: jobId }, { session });
      await this.tenderJobProgressRepo.deleteOne({ jobId }, { session });
    });
    await this.userFileProvider.deleteMany(job.files);
    return { success: true };
  }

  private async findOneOrFail(jobId: string) {
    const job = await this.tenderJobProgressRepo.findOne({ jobId });
    if (!job) throw notFound('tender job', jobId);
    return job;
  }

  private drafts(jobId: string) {
    return this.draftContractualLocationRepo.find({ ocrJobId: jobId }, { sort: { _id: 1 } });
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
