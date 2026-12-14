import { createHash } from 'node:crypto';

import type { Fs251CriticalOcr, Fs251Record, PageOrientation } from '@erp-ocr/schema';
import { ObjectId } from 'bson';

import { extractFields, isCertificateCandidate } from './certificateFields';
import type { Fs251OpenFile } from './pageReader';

export const AWAITING_VISION = 'Awaiting vision extraction; reference OCR does not populate certificate fields';
export const UNCERTAIN_ORIENTATION = 'Uncertain page orientation; review source image';

/** Pages with less native text than this are read by OCR. */
const MIN_NATIVE_TEXT = 80;

export const REFERENCE_EXTRACTION_VERSION = 'fs251-v5-critical-ocr';

/** The file a record comes from. */
export interface RecordSource {
  contract: ObjectId;
  file: ObjectId;
  fileName: string;
  sha256: string;
  jobId: string;
}

/** A record is identified by contract, file content and page, as in the PoC. */
export function recordKey(contract: ObjectId, sha256: string, page: number): string {
  return createHash('sha256').update(`${contract.toHexString()}:${sha256}:${page}`).digest('hex').slice(0, 24);
}

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Prepare every page of a file for vision, as the PoC's `prepareCertificateReferences`: turn it upright, read reference
 * text (native, or OCR for scans) and, on likely certificate pages, the critical fields. Reference OCR never decides
 * whether a page is a certificate and never fills the record's serial, client or premises; the vision model does.
 */
export async function readReferences(
  file: Fs251OpenFile,
  source: RecordSource,
  pageLimit: number,
  progress: (phase: string) => Promise<void>,
  signal: AbortSignal,
): Promise<Fs251Record[]> {
  const records: Fs251Record[] = [];
  const pages = file.pages.slice(0, pageLimit);
  for (const { page, text: nativeText } of pages) {
    signal.throwIfAborted();
    await progress(`Preparing reference OCR and orientation for page ${page} of ${pages.length}`);
    let text = nativeText;
    const warnings = [AWAITING_VISION];
    let orientation: PageOrientation | null = null;
    try {
      orientation = (await file.prepare(page)).orientation;
      if (text.replace(/\s/g, '').length < MIN_NATIVE_TEXT) text = await file.ocrText(page);
    } catch (error) {
      warnings.push(`Reference OCR/orientation failed: ${failure(error)}`);
    }
    let criticalOcr: Fs251CriticalOcr | null = null;
    let criticalOcrStatus: Fs251Record['criticalOcrStatus'] = 'not_candidate';
    if (isCertificateCandidate(text)) {
      try {
        criticalOcr = await file.criticalFields(page);
        criticalOcrStatus = 'available';
      } catch (error) {
        criticalOcrStatus = 'failed';
        warnings.push(`Targeted critical-field OCR failed: ${failure(error)}`);
      }
    }
    if (orientation?.uncertain) warnings.push(UNCERTAIN_ORIENTATION);
    if (file.pages.length > pageLimit) {
      warnings.push(
        `Incomplete document: page limit ${pageLimit} of ${file.pages.length}; additional certificates may exist`,
      );
    }
    const now = new Date();
    records.push({
      _id: new ObjectId(),
      contract: source.contract,
      key: recordKey(source.contract, source.sha256, page),
      file: source.file,
      fileName: source.fileName,
      jobId: source.jobId,
      page,
      endPage: page,
      serial: null,
      premises: '',
      client: '',
      statedContract: null,
      method: 'reference-only',
      extractionVersion: REFERENCE_EXTRACTION_VERSION,
      warnings,
      extractedText: text,
      referenceFields: extractFields(text),
      criticalOcr,
      criticalOcrStatus,
      pageOrientation: orientation,
      vision: null,
      geography: [],
      match: null,
      decisions: [],
      createdAt: now,
      updatedAt: now,
    });
  }
  return records;
}
