import { createHash } from 'node:crypto';

import {
  DraftContractualLocationRepository,
  ServiceContractRepository,
  TenderJobProgressRepository,
} from '@erp-ocr/db/core';
import { type JobWorker, JobTimeoutError, type Task, type TaskContext } from '@erp-ocr/jobs';
import {
  type DraftContractualLocation,
  EMPTY_ADDRESS,
  type JobProgress,
  type TenderModelFallback,
  type TenderResultStatus,
} from '@erp-ocr/schema';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { APICallError } from 'ai';
import { ObjectId } from 'bson';
import { z } from 'zod';

import { OpenRouterService } from '../fs251/openRouter';
import { openPageSource, type PageSource as RenderedFile } from '../fs251/pageImages';
import { UserFileProvider } from '../providers/UserFileProvider';
import { extractTender } from '../tender/extractTender';
import { type PageText, pdfText } from '../tender/pdfText';
import { discoverAndExtract, ModelNoResponseError, type TenderModelCaller } from '../tender/tenderAi';
import type { ParsedLocation } from '../tender/tenderTable';

/**
 * Queued by `TenderJobProgressService.submit` and `resumeJob` through the jobs outbox; the core worker
 * (`src/worker.ts`) registers the handler with `registerTenderExtraction` and runs it.
 */
export const tenderExtractionTask: Task<{ jobId: string }> = {
  name: 'tender.extract.v1',
  schema: z.strictObject({ jobId: z.string().min(1).max(64) }),
};

/**
 * How long one run may take. A vision model can take minutes per request, so a full AI extraction runs far past the
 * worker's five-minute default.
 */
export const TENDER_EXTRACTION_TIMEOUT_MS = 60 * 60_000;

/** Where a page of the combined page sequence came from. */
export interface PageSource {
  file: ObjectId;
  page: number;
}

/** Map a parsed tender row to saferp's draft shape; the parser yields no district, department or category. */
export function toDraftLocation(
  job: Pick<JobProgress, 'contractId' | 'jobId'>,
  contractNumber: string,
  row: ParsedLocation,
  sources: ReadonlyMap<number, PageSource>,
  now = new Date(),
): DraftContractualLocation {
  const [firstPage] = row.pages;
  const first = firstPage === undefined ? undefined : sources.get(firstPage);
  if (!first) throw new Error(`Page ${firstPage} has no source file.`);
  // A row continued into another file keeps only the pages of the file it started in.
  const sourcePage = row.pages
    .flatMap((page) => {
      const source = sources.get(page);
      return source?.file.equals(first.file) ? [source.page] : [];
    })
    .join(',');
  return {
    _id: new ObjectId(),
    contractNumber,
    contract: job.contractId,
    contractualCode: row.item,
    contractualName: row.name,
    department: null,
    region: row.region,
    district: null,
    category: null,
    address: { ...EMPTY_ADDRESS },
    geoAddress: null,
    geoScore: null,
    geometry: null,
    rawData: {
      category: null,
      department: null,
      district: null,
      itemNumber: row.item,
      method: row.method,
      nameOfVenue: row.name,
      region: row.region,
      sourcePage,
      structureNumber: row.structureId,
      evidenceQuote: row.evidenceQuote ?? null,
    },
    sourcePage,
    sourceFile: first.file,
    ocrJobId: job.jobId,
    warnings: row.warnings,
    createdAt: now,
    updatedAt: now,
  };
}

/** What a run produced, before it is stored. */
interface RunOutcome {
  status: TenderResultStatus;
  locations: ParsedLocation[];
  indexedPages: number;
  selectedPages: number[];
  failedPages: number[];
  lowTextPages: number[];
  warnings: string[];
}

/** The job's PDFs as one page sequence, with a renderer for pages a model must see as images. */
interface OpenedTender {
  pages: PageText[];
  sources: Map<number, PageSource>;
  /** Names the files' contents, for the response cache. */
  sourceKey: string;
  image: (page: number) => Promise<Buffer>;
  close(): Promise<void>;
}

/**
 * Reads a queued job's tender PDFs and replaces the job's drafts. `parse` runs `extractTender`; `ai` runs
 * `discoverAndExtract` with the models stored on the job, so later changes to the shared settings do not affect it.
 */
export class TenderExtractionHandler {
  @Inject() declare private tenderJobProgressRepo: TenderJobProgressRepository;
  @Inject() declare private serviceContractRepo: ServiceContractRepository;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private draftContractualLocationRepo: DraftContractualLocationRepository;
  @Inject() declare private openRouterService: OpenRouterService;
  @Inject() declare protected logger: Logger;

  /**
   * Repeating a run is safe: drafts are replaced per job and a finished job is left unchanged. Answers a paid run
   * already received come from the response cache, so resuming does not pay for them again.
   * The files are parsed as one page sequence in upload order, so a table may continue into the next file.
   */
  async run(jobId: string, context: Pick<TaskContext, 'signal'>): Promise<void> {
    const job = await this.tenderJobProgressRepo.findOne({ jobId });
    // A failed job waits for a user: resuming sets it queued, so only the worker's own retry finds it failed.
    if (!job || job.status === 'done' || job.status === 'failed') return;
    const update = async (set: Partial<JobProgress>) => {
      await this.tenderJobProgressRepo.updateOne({ jobId }, { $set: { ...set, updatedAt: new Date() } });
    };
    let opened: OpenedTender | undefined;
    try {
      await update({ status: 'processing', currentPhase: 'Reading PDF text', errorMessage: null });
      const contract = await this.serviceContractRepo.findOne({ _id: job.contractId });
      if (!contract) throw new Error('The service contract no longer exists.');
      opened = await this.open(job.files, context.signal);
      const tender = opened;
      await update({ totalPages: tender.pages.length });
      let requests = 0;
      const call = this.caller(job, context.signal, () => requests++);
      const progress = (pagesProcessed: number, totalPages: number, currentPhase: string) =>
        update({ pagesProcessed, totalPages, currentPhase });
      const outcome: RunOutcome =
        job.action === 'ai'
          ? await discoverAndExtract({
              call,
              image: tender.image,
              sourceKey: tender.sourceKey,
              signal: context.signal,
              pages: tender.pages,
              progress: (phase, done, of) => progress(done, of, phase),
            })
          : await extractTender(tender.pages, { signal: context.signal, progress });
      const drafts = outcome.locations.map((row) => toDraftLocation(job, contract.jobNumber, row, tender.sources));
      await this.draftContractualLocationRepo.deleteMany({ ocrJobId: jobId });
      if (drafts.length) await this.draftContractualLocationRepo.insertMany(drafts);
      await update({
        status: 'done',
        currentPhase: `Saved ${drafts.length} draft locations`,
        pagesProcessed: outcome.selectedPages.length,
        totalPages: outcome.selectedPages.length,
        result: {
          status: outcome.status,
          locationCount: drafts.length,
          indexedPages: outcome.indexedPages,
          selectedPages: outcome.selectedPages,
          failedPages: outcome.failedPages,
          lowTextPages: outcome.lowTextPages,
          warnings: outcome.warnings,
          requests,
        },
      });
    } catch (error) {
      // A worker shutdown retries through the worker. A run past its time limit fails like any other failure, so it
      // waits for a user to resume it instead of being retried, and paid, without asking.
      if (context.signal.aborted && !(context.signal.reason instanceof JobTimeoutError)) throw error;
      this.logger.warn('Tender extraction failed.', { jobId, error });
      const errorMessage =
        context.signal.reason instanceof JobTimeoutError
          ? `The run took longer than ${TENDER_EXTRACTION_TIMEOUT_MS / 60_000} minutes. Resume it to continue; answers already received are reused.`
          : (error instanceof Error && error.message) || 'Failed';
      const modelFallback = error instanceof ModelNoResponseError ? this.fallbackOffer(job, error) : null;
      await update({
        status: 'failed',
        currentPhase: modelFallback ? 'Waiting for approval to use the discovery model' : 'Failed',
        errorMessage,
        ...(modelFallback && { modelFallback }),
      });
    } finally {
      await opened?.close();
    }
  }

  /**
   * Model requests with the job's models: discovery for `tender-discovery`, extraction for every other stage. An
   * extraction step with no answer throws `ModelNoResponseError`, so the job can offer the discovery model instead.
   */
  private caller(job: JobProgress, signal: AbortSignal, onPaid: () => void): TenderModelCaller {
    return async (request) => {
      const discovery = request.stage === 'tender-discovery';
      const modelId = discovery ? job.models.discovery : job.models.extraction;
      if (!modelId) {
        throw new Error(
          `No tender ${discovery ? 'discovery' : 'extraction'} model is configured for this job. No paid request was made.`,
        );
      }
      try {
        const { output, cached } = await this.openRouterService.structuredCall({ ...request, modelId, signal });
        if (!cached) onPaid();
        return output;
      } catch (error) {
        if (!discovery && !signal.aborted && noResponse(error)) {
          throw new ModelNoResponseError(request.stage, modelId, error);
        }
        throw error;
      }
    };
  }

  /** Fail the job with an offer to use its discovery model, unless it has none or already runs with it. */
  private fallbackOffer(job: JobProgress, error: ModelNoResponseError): TenderModelFallback | null {
    const to = job.models.discovery;
    if (!to || to === error.modelId) return null;
    return { from: error.modelId, to, stage: error.stage, approvedAt: null };
  }

  /** The text of every page of the files, numbered as one sequence in upload order. */
  private async open(files: readonly ObjectId[], signal: AbortSignal): Promise<OpenedTender> {
    const pages: PageText[] = [];
    const sources = new Map<number, PageSource>();
    const contents = new Map<string, Uint8Array>();
    for (const file of files) {
      const data = await this.userFileProvider.readContent(file);
      contents.set(file.toHexString(), data);
      for (const page of await pdfText(data, signal)) {
        const combined = pages.length + 1;
        sources.set(combined, { file, page: page.page });
        pages.push({ ...page, page: combined });
      }
    }
    const hashes = (await this.userFileProvider.find(files)).map((f) => f.sha256).sort();
    const sourceKey = createHash('sha256').update(hashes.join(':')).digest('hex');
    const rendered = new Map<string, Promise<RenderedFile>>();
    return {
      pages,
      sources,
      sourceKey,
      image: async (page) => {
        const source = sources.get(page);
        if (!source) throw new Error(`Page ${page} has no source file.`);
        const key = source.file.toHexString();
        let file = rendered.get(key);
        if (!file) {
          const data = contents.get(key);
          if (!data) throw new Error(`Page ${page} has no source file.`);
          file = openPageSource(data, 'application/pdf', signal);
          rendered.set(key, file);
        }
        return (await file).render(source.page);
      },
      async close() {
        for (const file of rendered.values()) await (await file).close();
      },
    };
  }
}

/**
 * Whether a model request got no answer: a timeout, a network failure, or the provider being overloaded or down. A
 * refused or malformed answer is not one, nor a budget or key failure, which another model would not fix.
 */
export function noResponse(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || /aborted due to timeout/i.test(error.message)) return true;
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    return status === undefined || status === 408 || status === 429 || status >= 500;
  }
  return false;
}

export function registerTenderExtraction(worker: JobWorker, handler: TenderExtractionHandler): void {
  worker.define(tenderExtractionTask, (payload, context) => handler.run(payload.jobId, context), {
    timeoutMS: TENDER_EXTRACTION_TIMEOUT_MS,
    lockLifetimeMS: TENDER_EXTRACTION_TIMEOUT_MS + 5 * 60_000,
  });
}
