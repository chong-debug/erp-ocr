import {
  ContractualLocationRepository,
  Fs251JobProgressRepository,
  Fs251RecordRepository,
  ServiceContractRepository,
} from '@erp-ocr/db/core';
import { type JobWorker, JobTimeoutError, type Task, type TaskContext } from '@erp-ocr/jobs';
import {
  type Fs251JobProgress,
  type Fs251Record,
  Fs251VisionContradiction,
  Fs251VisionResponse,
  type UploadedUserFile,
} from '@erp-ocr/schema';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { z } from 'zod';

import { AppConfig } from '../config';
import { AlsGeocoder, geocodePremises } from '../fs251/als';
import { matchRecord, type MatchLocation } from '../fs251/matching';
import { OpenRouterService } from '../fs251/openRouter';
import { Fs251PageReader, type Fs251OpenFile } from '../fs251/pageReader';
import { hasRows } from '../fs251/recordRows';
import { readReferences, REFERENCE_EXTRACTION_VERSION } from '../fs251/references';
import { applyVision, VISION_EXTRACTION_VERSION, VISION_PROMPT, VISION_SYSTEM } from '../fs251/vision';
import { Fs251RecordProvider } from '../providers/Fs251RecordProvider';
import { UserFileProvider } from '../providers/UserFileProvider';
import { errorFields } from './errorFields';

/**
 * Queued by `Fs251JobProgressService.submit` and `resumeJob` through the jobs outbox; the core worker
 * (`src/worker.ts`) registers the handler with `registerFs251Extraction` and runs it.
 */
export const fs251ExtractionTask: Task<{ jobId: string }> = {
  name: 'fs251.extract.v1',
  schema: z.strictObject({ jobId: z.string().min(1).max(64) }),
};

/**
 * How long one run may take. A vision page takes up to the model's 180 s, and a job reads up to 100 files; a run past
 * this fails, and resuming it continues: pages already read are kept and not paid for again.
 */
export const FS251_EXTRACTION_TIMEOUT_MS = 60 * 60_000;

/** After this many address lookups fail in a row, the rest of the job skips the service. */
const MAX_GEOCODING_FAILURES = 3;
const GEOCODING_UNAVAILABLE = 'Address service unavailable after repeated failures. Retry geocoding later.';

const message = (error: unknown) => (error instanceof Error && error.message) || 'Failed';

/** What one job run reads and writes, shared by its steps. */
interface RunState {
  job: Fs251JobProgress;
  contractNumber: string;
  confirmed: boolean;
  locations: MatchLocation[];
  signal: AbortSignal;
  geocodingFailures: number;
  pagesProcessed: number;
  totalPages: number;
}

/**
 * Reads a queued job's FS251 files into records, as the PoC's `certificates` job. Every page is prepared with local
 * OCR; in a vision job the vision model then reads it, the premises are geocoded and the record is matched against
 * the contract's contractual locations. Repeating a run is safe: records are keyed by contract, file content and page,
 * a reviewed record is never overwritten, and a page already read by the same vision model is not paid for again.
 */
export class Fs251ExtractionHandler {
  @Inject() declare private appConfig: AppConfig;
  @Inject() declare private fs251JobProgressRepository: Fs251JobProgressRepository;
  @Inject() declare private fs251RecordRepository: Fs251RecordRepository;
  @Inject() declare private serviceContractRepository: ServiceContractRepository;
  @Inject() declare private contractualLocationRepository: ContractualLocationRepository;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private fs251RecordProvider: Fs251RecordProvider;
  @Inject() declare private fs251PageReader: Fs251PageReader;
  @Inject() declare private openRouterService: OpenRouterService;
  @Inject() declare private alsGeocoder: AlsGeocoder;
  @Inject() declare protected logger: Logger;

  async run(jobId: string, context: Pick<TaskContext, 'signal'>): Promise<void> {
    const job = await this.fs251JobProgressRepository.findOne({ jobId });
    if (!job || job.status === 'done') return;
    const session = this.fs251PageReader.session();
    try {
      await this.update(jobId, { status: 'processing', currentPhase: 'Starting', errorMessage: null });
      const contract = await this.serviceContractRepository.findOne({ _id: job.contractId });
      if (!contract) throw new Error('The service contract no longer exists.');
      // Fail before reading anything when the chosen model cannot be used; no paid request is made.
      if (job.mode === 'vision') await this.openRouterService.visionModel(job.visionModel ?? '');
      const state: RunState = {
        job,
        contractNumber: contract.jobNumber,
        confirmed: !!contract.locationsConfirmedAt,
        locations: await this.contractualLocationRepository.find({ contract: job.contractId }),
        signal: context.signal,
        geocodingFailures: 0,
        pagesProcessed: 0,
        totalPages: 0,
      };
      const files = await this.userFileProvider.find(job.files);
      const ordered = job.files.flatMap((id) => files.filter((file) => file._id.equals(id)));
      for (const [index, file] of ordered.entries()) {
        const label = `File ${index + 1}/${ordered.length}`;
        await this.update(jobId, { currentPhase: label });
        const open = await session.open(
          await this.userFileProvider.readContent(file._id),
          file.contentType,
          context.signal,
        );
        try {
          await this.readFile(state, file, open, label);
        } finally {
          await open.close();
        }
      }
      // Accepted matches file their sublocations, as a review decision does.
      await this.fs251RecordProvider.fileSublocations(job.contractId);
      const recordCount = await this.fs251RecordRepository.count({
        contract: job.contractId,
        file: { $in: job.files },
      });
      await this.update(jobId, {
        status: 'done',
        currentPhase: `Finished ${ordered.length} files. ${
          state.confirmed
            ? 'Review extracted premises and proposed matches.'
            : 'Confirm the location list to generate matches.'
        }`,
        recordCount,
      });
    } catch (error) {
      // A worker shutdown retries through the worker. A run past its time limit fails like any other failure, so it
      // waits for a user to resume it instead of being retried, and paid, without asking.
      const timedOut = context.signal.reason instanceof JobTimeoutError;
      if (context.signal.aborted && !timedOut) throw error;
      this.logger.warn('FS251 extraction failed.', { jobId, ...errorFields(error) });
      const errorMessage = timedOut
        ? `The run took longer than ${FS251_EXTRACTION_TIMEOUT_MS / 60_000} minutes. Resume it to continue; pages already read are kept.`
        : message(error);
      await this.update(jobId, { status: 'failed', currentPhase: 'Failed', errorMessage });
    } finally {
      await session.close();
    }
  }

  private async readFile(state: RunState, file: UploadedUserFile, open: Fs251OpenFile, label: string) {
    const { job, signal } = state;
    const { maxFilePages } = this.appConfig.fs251;
    state.totalPages += Math.min(open.pages.length, maxFilePages);
    await this.update(job.jobId, { totalPages: state.totalPages });
    const references = await readReferences(
      open,
      {
        contract: job.contractId,
        file: file._id,
        fileName: file.filename,
        sha256: file.sha256,
        jobId: job.jobId,
        contractNumber: state.contractNumber,
      },
      maxFilePages,
      (phase) => this.update(job.jobId, { currentPhase: `${label} · ${phase}` }),
      signal,
    );
    for (const reference of references) {
      signal.throwIfAborted();
      await this.readPage(state, reference, open, label);
      state.pagesProcessed++;
      await this.update(job.jobId, { pagesProcessed: state.pagesProcessed });
    }
  }

  /** Save one page's record, unless that would discard a review or repeat a paid reading. */
  private async readPage(state: RunState, reference: Fs251Record, open: Fs251OpenFile, label: string) {
    const { job } = state;
    const existing = await this.fs251RecordRepository.findOne({ contract: job.contractId, key: reference.key });
    if (existing) {
      // A person's decision or correction is never overwritten by a later reading, nor is a vision reading by a local
      // job; only Part 1–3 rows they lack are added, so a reviewed certificate shows its rows in 地點詳情.
      const kept =
        existing.decisions.length ||
        existing.corrections?.length ||
        (job.mode === 'local' && (existing.vision || existing.extractionVersion === REFERENCE_EXTRACTION_VERSION));
      if (kept) {
        // Rows a person corrected stay, even when they removed them all.
        const rowsCorrected = existing.corrections?.some((correction) => correction.field === 'parts');
        if (hasRows(reference) && !hasRows(existing) && !rowsCorrected) {
          const { inspectionItems, installationWorks, defects } = reference;
          await this.fs251RecordRepository.persist({ ...existing, inspectionItems, installationWorks, defects });
        }
        return;
      }
      if (existing.vision?.model === job.visionModel && existing.extractionVersion === VISION_EXTRACTION_VERSION)
        return;
    }
    let record: Fs251Record = existing
      ? {
          ...reference,
          _id: existing._id,
          createdAt: existing.createdAt,
          geography: existing.geography,
          location: existing.location,
        }
      : reference;
    if (job.mode === 'vision' && job.visionModel) {
      await this.update(job.jobId, { currentPhase: `${label} · Vision OCR page ${record.page}` });
      const { image, orientation } = await open.prepare(record.page);
      const { output, raw } = await this.openRouterService.structuredCall({
        stage: 'vision-address',
        modelId: job.visionModel,
        schema: Fs251VisionResponse,
        system: VISION_SYSTEM,
        prompt: VISION_PROMPT,
        images: [image],
        signal: state.signal,
      });
      try {
        record = applyVision(record, output, raw, job.visionModel, orientation, state.contractNumber);
      } catch (error) {
        // One contradictory page keeps its local reading for review rather than failing every file of the job.
        if (!(error instanceof Fs251VisionContradiction)) throw error;
        this.logger.warn('FS251 vision reading rejected.', { jobId: job.jobId, page: record.page, error });
        record = {
          ...record,
          warnings: [...record.warnings, `Vision reading rejected: ${error.message}; review source image`],
        };
      }
      await this.update(job.jobId, { currentPhase: `${label} · Geocoding certificate page ${record.page}` });
      record = await geocodePremises(
        record,
        (query) => this.alsGeocoder.lookup(query),
        state.geocodingFailures >= MAX_GEOCODING_FAILURES ? GEOCODING_UNAVAILABLE : undefined,
      );
      const failed = record.geography.filter((e) => e.active && e.status === 'failed');
      if (failed.length) {
        state.geocodingFailures++;
        this.logger.warn('FS251 geocoding failed.', { jobId: job.jobId, errors: failed.map((e) => e.error) });
      } else state.geocodingFailures = 0;
    }
    if (record.serial) {
      const sameSerial = await this.fs251RecordRepository.findOne(
        { contract: job.contractId, serial: record.serial, key: { $ne: record.key } },
        { projection: { _id: 1 } },
      );
      if (sameSerial) record.warnings.push(`Repeated serial number; compare record ${sameSerial._id.toHexString()}`);
    }
    record.match = matchRecord(record, state.locations, state.confirmed);
    if (existing) await this.fs251RecordRepository.persist(record);
    else await this.fs251RecordRepository.create(record);
  }

  private async update(jobId: string, set: Partial<Fs251JobProgress>) {
    await this.fs251JobProgressRepository.updateOne({ jobId }, { $set: { ...set, updatedAt: new Date() } });
  }
}

export function registerFs251Extraction(worker: JobWorker, handler: Fs251ExtractionHandler): void {
  worker.define(fs251ExtractionTask, (payload, context) => handler.run(payload.jobId, context), {
    timeoutMS: FS251_EXTRACTION_TIMEOUT_MS,
    lockLifetimeMS: FS251_EXTRACTION_TIMEOUT_MS + 5 * 60_000,
  });
}
