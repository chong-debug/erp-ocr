import { createHash } from 'node:crypto';

import type { Fs251CriticalOcr, Fs251Record, PageOrientation } from '@erp-ocr/schema';
import { ObjectId } from 'bson';

import { extractFields, isCertificateCandidate } from './certificateFields';
import { SERIAL_PATTERN } from './formFields';
import type { Fs251OpenFile } from './pageReader';
import { type CertificateRows, certificateRows, hasRows } from './recordRows';

export const AWAITING_VISION = 'Awaiting vision extraction; reference OCR does not populate certificate fields';
export const UNCERTAIN_ORIENTATION = 'Uncertain page orientation; review source image';

/** Pages with less native text than this are read by OCR. */
const MIN_NATIVE_TEXT = 80;

export const REFERENCE_EXTRACTION_VERSION = 'fs251-v7-part-tables';

/** Warnings for a field local OCR could not read confidently. */
export const LOCAL_SERIAL_UNSURE = 'Serial number not confidently transcribed by local OCR; review source image';
export const LOCAL_CLIENT_UNSURE = 'Client name not confidently transcribed by local OCR; review source image';
export const LOCAL_PREMISES_UNSURE = 'Premises not confidently transcribed by local OCR; review source image';
export const MISSING_SERIAL = 'Missing certificate serial number';
export const MISSING_ADDRESS = 'Missing address; review source image';

const lettersOf = (s: string) => s.match(/[A-Za-z]{3,}/g)?.join('').length ?? 0;

/** The serial, client and premises local OCR read confidently enough to use, by the PoC's thresholds; else null. */
export interface LocalFields {
  serial: string | null;
  client: string | null;
  premises: string | null;
}

export function confidentLocalFields(critical: Fs251CriticalOcr | null): LocalFields {
  const confident = (confidence: number | null | undefined, minimum: number) =>
    confidence !== null && confidence !== undefined && confidence >= minimum;
  if (!critical) return { serial: null, client: null, premises: null };
  return {
    serial:
      confident(critical.serialConfidence, 70) && SERIAL_PATTERN.test(critical.serial ?? '') ? critical.serial : null,
    client: confident(critical.clientConfidence, 60) && lettersOf(critical.client) >= 6 ? critical.client : null,
    premises:
      confident(critical.premisesConfidence, 60) && lettersOf(critical.premises) >= 8 ? critical.premises : null,
  };
}

/** The 11- or 18-digit serial number in a file name, as suppliers often name files by it. */
export function fileNameSerial(fileName: string): string | null {
  return fileName.match(/(?<!\d)(\d{18}|\d{11})(?!\d)/)?.[1] ?? null;
}

/** Warnings on a contract number the certificate states that is not the service contract's. */
export const statedContractWarnings = (stated: string | null, contractNumber: string) =>
  stated && stated !== contractNumber ? [`Historical/different stated contract: ${stated}`] : [];

/** The file a record comes from. */
export interface RecordSource {
  contract: ObjectId;
  file: ObjectId;
  fileName: string;
  sha256: string;
  jobId: string;
  /** The service contract's job number, to flag certificates that state another contract. */
  contractNumber: string;
}

/** A record is identified by contract, file content and page, as in the PoC. */
export function recordKey(contract: ObjectId, sha256: string, page: number): string {
  return createHash('sha256').update(`${contract.toHexString()}:${sha256}:${page}`).digest('hex').slice(0, 24);
}

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Read every page of a file, as the PoC's `prepareCertificateReferences`: turn it upright, read reference text
 * (native, or OCR for scans), the Part 1–3 tables with tesseract (saferp's `inspectionItems`, `installationWorks` and
 * `defects`) and, on likely certificate pages, the serial, client and premises by their labels.
 * Unlike the PoC, values local OCR reads confidently fill the record, so a local job needs no vision model; the
 * others are left empty with a warning. A serial that differs from the file name, or between pages, is flagged.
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
    const warnings: string[] = [];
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
    // Every page's tables are read: a form's rows run onto later pages, and OCR can garble the titles a form page is
    // recognised by.
    let rows: CertificateRows = { inspectionItems: [], installationWorks: [], defects: [] };
    try {
      await progress(`Reading the Part 1–3 tables of page ${page} of ${pages.length}`);
      const tables = await file.certificate(page);
      rows = certificateRows(tables.parts);
      if (hasRows(rows)) warnings.push(...tables.warnings);
    } catch (error) {
      warnings.push(`Part 1–3 table OCR failed: ${failure(error)}`);
    }
    const referenceFields = extractFields(text);
    const local = confidentLocalFields(criticalOcr);
    if (criticalOcrStatus === 'not_candidate') warnings.push(AWAITING_VISION);
    else {
      if (!local.serial) warnings.push(LOCAL_SERIAL_UNSURE, MISSING_SERIAL);
      if (!local.client) warnings.push(LOCAL_CLIENT_UNSURE);
      if (!local.premises) warnings.push(LOCAL_PREMISES_UNSURE, MISSING_ADDRESS);
      warnings.push(...statedContractWarnings(referenceFields.statedContract, source.contractNumber));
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
      serial: local.serial,
      premises: local.premises ?? '',
      client: local.client ?? '',
      statedContract: criticalOcrStatus === 'not_candidate' ? null : referenceFields.statedContract,
      method: local.serial || local.client || local.premises ? 'local-ocr' : 'reference-only',
      extractionVersion: REFERENCE_EXTRACTION_VERSION,
      warnings,
      extractedText: text,
      referenceFields,
      criticalOcr,
      criticalOcrStatus,
      pageOrientation: orientation,
      vision: null,
      ...rows,
      geography: [],
      match: null,
      decisions: [],
      corrections: [],
      location: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  return withSerialChecks(records, source.fileName);
}

/** Flag serial numbers that differ from the file name's, or between the file's pages; never change them. */
function withSerialChecks(records: Fs251Record[], fileName: string): Fs251Record[] {
  const named = fileNameSerial(fileName);
  const serials = [...new Set(records.map((record) => record.serial).filter((serial) => serial !== null))];
  return records.map((record) => {
    if (!record.serial) return record;
    const warnings = [...record.warnings];
    if (named && record.serial !== named) warnings.push(`Serial number differs from the file name (${named}); review`);
    if (serials.length > 1) warnings.push(`Pages of this file show different serial numbers: ${serials.join(', ')}`);
    return { ...record, warnings };
  });
}
