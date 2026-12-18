import type { CertificateReading } from '@erp-ocr/contract/core';
import type { DefectItem, InspectionItem, InstallationWorkItem } from '@erp-ocr/schema';

import type { Fs251OpenFile } from './pageReader';
import { certificateRows, deadlineFrom, earliestCompletion } from './recordRows';
import { confidentLocalFields } from './references';

/** About how long tesseract takes for one page: turning it upright, the labelled fields, then the tables cell by cell. */
export const READ_MS_PER_PAGE = 90_000;

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Read an uploaded FS251 for the add dialog with tesseract only, every page up to `maxPages`. A form spills its Part
 * 1–3 rows onto later pages and contractors add schedules, and OCR of a scan can garble the printed titles a page is
 * recognised by, so no page is skipped: each page's tables are read and their rows joined in page order. The serial
 * number is the first one read confidently by its label; the contractor and signing block are the first read. What
 * could not be read, or was read unsurely, is a warning naming its page, for the person checking it.
 */
export async function readCertificate(
  file: Fs251OpenFile,
  signal: AbortSignal,
  maxPages: number,
): Promise<CertificateReading> {
  const pages = file.pages.slice(0, maxPages);
  const warnings: string[] = [];
  const inspectionItems: InspectionItem[] = [];
  const installationWorks: InstallationWorkItem[] = [];
  const defects: DefectItem[] = [];
  let first: number | null = null;
  let serialNumber: string | null = null;
  let contractorName: string | null = null;
  let signatoryName: string | null = null;
  let signingDate: string | null = null;

  for (const { page } of pages) {
    signal.throwIfAborted();
    await file.prepare(page);
    if (!serialNumber) {
      try {
        serialNumber = confidentLocalFields(await file.criticalFields(page)).serial;
        if (serialNumber) first ??= page;
      } catch {
        // A page without the serial's label, such as a schedule, has none to read.
      }
    }
    signal.throwIfAborted();
    let reading;
    try {
      reading = await file.certificate(page);
    } catch (error) {
      warnings.push(`Page ${page}: the tables could not be read: ${failure(error)}`);
      continue;
    }
    const rows = certificateRows(reading.parts);
    if (rows.inspectionItems.length + rows.installationWorks.length + rows.defects.length) first ??= page;
    inspectionItems.push(...rows.inspectionItems);
    installationWorks.push(...rows.installationWorks);
    defects.push(...rows.defects);
    contractorName ??= reading.contractor.name;
    signatoryName ??= reading.signing.signatoryName;
    signingDate ??= reading.signing.date;
    warnings.push(...reading.warnings.map((warning) => `Page ${page}: ${warning}`));
  }

  const issuedAt = earliestCompletion(inspectionItems);
  if (!serialNumber) warnings.unshift('Serial number not confidently read; check it on the form');
  if (!issuedAt) warnings.unshift('No Part 1 completion date was read; enter the issue date');
  if (!inspectionItems.length && !installationWorks.length && !defects.length) {
    warnings.unshift(`No Part 1–3 rows were read on the ${pages.length} page(s); enter the details by hand`);
  }
  if (file.pages.length > pages.length) {
    warnings.push(`Only the first ${pages.length} of ${file.pages.length} pages were read`);
  }
  return {
    page: first,
    serialNumber,
    issuedAt,
    deadlineAt: issuedAt && deadlineFrom(issuedAt),
    inspectionItems,
    installationWorks,
    defects,
    contractorName,
    signatoryName,
    signingDate,
    warnings,
  };
}
