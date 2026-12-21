import type { Fs251JobQuery } from '@erp-ocr/contract/core';
import { Fs251JobProgressRepository } from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import type {
  Fs251ExtractionMode,
  Fs251JobProgress,
  Fs251JobProgressResult,
  Fs251JobSubmitResult,
  Fs251UploadReceipt,
  UploadedUserFile,
} from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import type { FileInfo } from '@jig-software/trest-core';
import { ObjectId } from 'bson';
import type { ClientSession, MongoClient } from 'mongodb';

import { AppConfig } from '../config';
import { OpenRouterService } from '../fs251/openRouter';
import { fs251ExtractionTask } from '../jobs/fs251Extraction';
import { fileNameKey, Fs251RecordProvider } from './Fs251RecordProvider';
import { JobService } from './JobService';
import { RuntimeSettingsService } from './RuntimeSettingsService';
import { ServiceContractProvider } from './ServiceContractProvider';
import { UserFileProvider } from './UserFileProvider';

const MAX_LISTED_JOBS = 50;

function toProgressResult({
  _id,
  submittedBy: _submittedBy,
  updatedAt: _updatedAt,
  ...job
}: Fs251JobProgress): Fs251JobProgressResult {
  return job;
}

/**
 * The life of an FS251 job, in order:
 *
 * 1. `submit` stores the new files and queues `fs251.extract.v1` for them and for re-uploaded current files; the core
 *    worker's `Fs251ExtractionHandler` then reads them into records (`queued` → `processing` → `done` or `failed`).
 * 2. `listJobs` / `getJobProgress` report progress; `resumeJob` queues a failed job again; `deleteJobProgress` removes
 *    a job that is not running. Records and files belong to the contract, not the job, so they stay.
 * 3. The records are reviewed through `Fs251RecordProvider`.
 */
export class Fs251JobProgressService {
  @Inject() declare private appConfig: AppConfig;
  @Inject() declare private jobService: JobService;
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private fs251RecordProvider: Fs251RecordProvider;
  @Inject() declare private runtimeSettingsService: RuntimeSettingsService;
  @Inject() declare private openRouterService: OpenRouterService;
  @Inject() declare private fs251JobProgressRepository: Fs251JobProgressRepository;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;

  /**
   * Store the files and queue one job. A file the contract already has is not stored again: if it is the current
   * version of its name it is read again, so a file read with local OCR can later be read with vision; an earlier
   * version is skipped. Without anything to read, no job is created.
   */
  async submit(
    contractId: ObjectId,
    uploads: readonly FileInfo[],
    mode: Fs251ExtractionMode,
    submittedBy: ObjectId,
  ): Promise<Fs251JobSubmitResult> {
    await this.serviceContractProvider.findOneOrFail(contractId);
    const { maxFiles } = this.appConfig.fs251;
    if (!uploads.length) throw badRequest('Choose at least one FS251 file.');
    if (uploads.length > maxFiles) throw badRequest(`Upload at most ${maxFiles} FS251 files at once.`);
    const visionModel = mode === 'vision' ? await this.visionModel() : null;
    const checked = await this.userFileProvider.check(uploads, true);

    const known = await this.fs251RecordProvider.contractFiles(contractId);
    const superseded = await this.fs251RecordProvider.supersededFiles(contractId);
    const names = new Set(known.map((file) => fileNameKey(file.filename)));
    const bySha = new Map<string, UploadedUserFile>(known.map((file) => [file.sha256, file]));
    const receipts: Fs251UploadReceipt[] = [];
    const files: ObjectId[] = [];
    for (const upload of checked) {
      const existing = bySha.get(upload.sha256);
      if (existing) {
        const current = !superseded.has(existing._id.toHexString());
        receipts.push({
          filename: upload.filename,
          file: existing._id,
          action: current ? 'duplicate' : 'duplicate_archived',
        });
        if (current && !files.some((id) => id.equals(existing._id))) files.push(existing._id);
        continue;
      }
      const [stored] = await this.userFileProvider.store([upload], 'CertificateSignatureImage', submittedBy);
      if (!stored) continue;
      const key = fileNameKey(stored.filename);
      receipts.push({
        filename: stored.filename,
        file: stored._id,
        action: names.has(key) ? 'new_version' : 'uploaded',
      });
      names.add(key);
      bySha.set(stored.sha256, stored);
      files.push(stored._id);
    }
    if (!files.length) return { jobId: null, receipts };

    const jobId = new ObjectId().toHexString();
    const fileNames = new Map(receipts.map((receipt) => [receipt.file.toHexString(), receipt.filename]));
    await this.transact(async (session) => {
      await this.fs251JobProgressRepository.create(
        {
          contractId,
          jobId,
          status: 'queued',
          currentPhase: 'Queued',
          documentName: files.map((file) => fileNames.get(file.toHexString())).join(', '),
          errorMessage: null,
          pagesProcessed: 0,
          totalPages: 0,
          files,
          mode,
          visionModel,
          recordCount: 0,
          submittedBy,
        },
        { session },
      );
      await this.enqueue(jobId, session);
    });
    return { jobId, receipts };
  }

  /** Like the tender jobs, every job that is not `done`, failed ones included, is listed as in progress. */
  async listJobs({ type, contractId }: Fs251JobQuery): Promise<Fs251JobProgressResult[]> {
    const jobs = await this.fs251JobProgressRepository.find(
      { ...(contractId && { contractId }), status: type === 'done' ? 'done' : { $ne: 'done' } },
      { sort: { createdAt: -1, _id: -1 }, limit: MAX_LISTED_JOBS },
    );
    return jobs.map(toProgressResult);
  }

  async getJobProgress(jobId: string): Promise<Fs251JobProgressResult> {
    return toProgressResult(await this.findOneOrFail(jobId));
  }

  async resumeJob(jobId: string): Promise<Fs251JobProgressResult> {
    const job = await this.findOneOrFail(jobId);
    if (job.status !== 'failed') throw conflict('Only failed FS251 jobs can be resumed.');
    return this.transact(async (session) => {
      const queued = await this.fs251JobProgressRepository.persist(
        { ...job, status: 'queued', currentPhase: 'Queued', errorMessage: null },
        { session },
      );
      await this.enqueue(jobId, session);
      return toProgressResult(queued);
    });
  }

  /** Remove a job from the lists. A queued job is dropped too: the worker skips a job it cannot find. */
  async deleteJobProgress(jobId: string) {
    const job = await this.findOneOrFail(jobId);
    if (job.status === 'processing') throw conflict('Wait for the FS251 job to finish before deleting it.');
    await this.fs251JobProgressRepository.deleteOne({ jobId });
    return { success: true };
  }

  /** The chosen vision model; the worker checks it against the catalog before any paid call. */
  private async visionModel(): Promise<string> {
    if (!this.openRouterService.configured) {
      throw conflict('Vision extraction is not configured: set OPENROUTER_API_KEY for core-server.');
    }
    const model = (await this.runtimeSettingsService.current()).fs251VisionModel;
    if (!model) throw conflict('Choose an FS251 vision model first.');
    return model;
  }

  private async findOneOrFail(jobId: string): Promise<Fs251JobProgress> {
    const job = await this.fs251JobProgressRepository.findOne({ jobId });
    if (!job) throw notFound('FS251 job', jobId);
    return job;
  }

  /** Write the outbox record the core worker turns into an `fs251.extract.v1` run; see `jobs/fs251Extraction.ts`. */
  private async enqueue(jobId: string, session: ClientSession) {
    const jobs = await this.jobService.get();
    await jobs.enqueueInTransaction(fs251ExtractionTask, { jobId }, session);
  }

  private transact<T>(action: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) => session.withTransaction(() => action(session)));
  }
}
