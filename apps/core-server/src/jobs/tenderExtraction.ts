import {
  DraftContractualLocationRepository,
  ServiceContractRepository,
  TenderJobProgressRepository,
} from '@erp-ocr/db/core';
import type { JobWorker, Task, TaskContext } from '@erp-ocr/jobs';
import { type DraftContractualLocation, EMPTY_ADDRESS, type JobProgress } from '@erp-ocr/schema';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { z } from 'zod';

import { UserFileProvider } from '../providers/UserFileProvider';
import { extractTender } from '../tender/extractTender';
import { type PageText, pdfText } from '../tender/pdfText';
import type { ParsedLocation } from '../tender/tenderTable';

/**
 * Queued by `TenderJobProgressService.submit` and `resumeJob` through the jobs outbox; the core worker
 * (`src/worker.ts`) registers the handler with `registerTenderExtraction` and runs it.
 */
export const tenderExtractionTask: Task<{ jobId: string }> = {
  name: 'tender.extract.v1',
  schema: z.strictObject({ jobId: z.string().min(1).max(64) }),
};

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
    },
    sourcePage,
    sourceFile: first.file,
    ocrJobId: job.jobId,
    warnings: row.warnings,
    createdAt: now,
    updatedAt: now,
  };
}

/** Reads a queued job's tender PDFs, parses their location tables and replaces the job's drafts. */
export class TenderExtractionHandler {
  @Inject() declare private tenderJobProgressRepo: TenderJobProgressRepository;
  @Inject() declare private serviceContractRepo: ServiceContractRepository;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private draftContractualLocationRepo: DraftContractualLocationRepository;
  @Inject() declare protected logger: Logger;

  /**
   * Repeating a run is safe: drafts are replaced per job and a finished job is left unchanged.
   * The files are parsed as one page sequence in upload order, so a table may continue into the next file.
   */
  async run(jobId: string, context: Pick<TaskContext, 'signal'>): Promise<void> {
    const job = await this.tenderJobProgressRepo.findOne({ jobId });
    if (!job || job.status === 'done') return;
    const update = async (set: Partial<JobProgress>) => {
      await this.tenderJobProgressRepo.updateOne({ jobId }, { $set: { ...set, updatedAt: new Date() } });
    };
    try {
      await update({ status: 'processing', currentPhase: 'Reading PDF text', errorMessage: null });
      const contract = await this.serviceContractRepo.findOne({ _id: job.contractId });
      if (!contract) throw new Error('The service contract no longer exists.');
      const { pages, sources } = await this.readPages(job.files, context.signal);
      await update({ totalPages: pages.length });
      const extraction = await extractTender(pages, {
        signal: context.signal,
        progress: (pagesProcessed, totalPages, currentPhase) => update({ pagesProcessed, totalPages, currentPhase }),
      });
      const drafts = extraction.locations.map((row) => toDraftLocation(job, contract.jobNumber, row, sources));
      await this.draftContractualLocationRepo.deleteMany({ ocrJobId: jobId });
      if (drafts.length) await this.draftContractualLocationRepo.insertMany(drafts);
      await update({
        status: 'done',
        currentPhase: `Saved ${drafts.length} draft locations`,
        pagesProcessed: extraction.selectedPages.length,
        totalPages: extraction.selectedPages.length,
        result: {
          status: extraction.status,
          locationCount: drafts.length,
          indexedPages: extraction.indexedPages,
          selectedPages: extraction.selectedPages,
          failedPages: extraction.failedPages,
          lowTextPages: extraction.lowTextPages,
          warnings: extraction.warnings,
        },
      });
    } catch (error) {
      // Cancellation retries through the worker; parsing failures stay failed until a user resumes the job.
      if (context.signal.aborted) throw error;
      this.logger.warn('Tender extraction failed.', { jobId, error });
      const errorMessage = (error instanceof Error && error.message) || 'Failed';
      await update({ status: 'failed', currentPhase: 'Failed', errorMessage });
    }
  }

  /** The text of every page of the files, numbered as one sequence in upload order. */
  private async readPages(files: readonly ObjectId[], signal: AbortSignal) {
    const pages: PageText[] = [];
    const sources = new Map<number, PageSource>();
    for (const file of files) {
      for (const page of await pdfText(await this.userFileProvider.readContent(file), signal)) {
        const combined = pages.length + 1;
        sources.set(combined, { file, page: page.page });
        pages.push({ ...page, page: combined });
      }
    }
    return { pages, sources };
  }
}

export function registerTenderExtraction(worker: JobWorker, handler: TenderExtractionHandler): void {
  worker.define(tenderExtractionTask, (payload, context) => handler.run(payload.jobId, context));
}
