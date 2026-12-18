import type {
  DefectItem,
  Fs251CertificateParts,
  Fs251Record,
  InspectionItem,
  InstallationWorkItem,
} from '@erp-ocr/schema';

/** saferp's Parts 1–3 rows of a certificate (`Certificate.inspectionItems`, `installationWorks`, `defects`). */
export interface CertificateRows {
  inspectionItems: InspectionItem[];
  installationWorks: InstallationWorkItem[];
  defects: DefectItem[];
}

/**
 * A printed date as the FS251 shows it, day first (`15/03/2024`, `15-3-24`, `15.03.2024`), as saferp's `parseDate`
 * reads `Completion Date`; null when it is not such a date.
 */
export function parsePrintedDate(text: string): Date | null {
  const match = text.trim().match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/);
  if (!match) return null;
  const [day, month, year] = match.slice(1).map(Number) as [number, number, number];
  const fullYear = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

const text = (value: string | null) => value?.trim() || null;
const date = (value: string | null) => (value ? parsePrintedDate(value) : null);
const code = (value: string | null) => {
  const number = Number(value?.trim() || Number.NaN);
  return Number.isFinite(number) ? number : null;
};

/**
 * saferp's Parts 1–3 rows from a reading of the printed tables, by tesseract or the vision model: codes as numbers and
 * dates parsed day first; what cannot be read is null.
 */
export function certificateRows(parts: Fs251CertificateParts | null | undefined): CertificateRows {
  return {
    inspectionItems: (parts?.part1AnnualInspection.rows ?? []).map((row) => ({
      code: code(row.code),
      typeOfFSI: text(row.type),
      location: text(row.installationLocation),
      commentOnCondition: text(row.condition),
      completionDate: date(row.completionDate),
      dueDate: date(row.dueDate),
    })),
    installationWorks: (parts?.part2Works.rows ?? []).map((row) => ({
      code: code(row.code),
      typeOfFSI: text(row.type),
      location: text(row.installationLocation),
      natureOfWork: text(row.natureOfWork),
      commentOnCondition: text(row.condition),
      completionDate: date(row.completionDate),
    })),
    defects: (parts?.part3Defects.rows ?? []).map((row) => ({
      code: code(row.code),
      typeOfFSI: text(row.type),
      location: text(row.installationLocation),
      outstandingDefects: text(row.description),
      commentOnDefects: text(row.comment),
    })),
  };
}

export const hasRows = (rows: Partial<CertificateRows>) =>
  Boolean(rows.inspectionItems?.length || rows.installationWorks?.length || rows.defects?.length);

export type RecordWithRows = Pick<Fs251Record, 'vision' | 'inspectionItems' | 'installationWorks' | 'defects'>;

/**
 * A record's Parts 1–3 rows: those tesseract stored on it, else those the vision model read, when it ran and
 * tesseract read none.
 */
export function recordRows(record: RecordWithRows): CertificateRows {
  if (hasRows(record)) {
    return {
      inspectionItems: record.inspectionItems ?? [],
      installationWorks: record.installationWorks ?? [],
      defects: record.defects ?? [],
    };
  }
  return certificateRows(record.vision?.response.certificate?.parts);
}

/** The earliest Part 1 completion date, the date saferp gives a certificate (`issuedAt`). */
export function earliestCompletion(inspectionItems: readonly InspectionItem[]): Date | null {
  const times = inspectionItems.flatMap(({ completionDate }) => (completionDate ? [completionDate.getTime()] : []));
  return times.length ? new Date(Math.min(...times)) : null;
}

/**
 * saferp `computeFs251DeadlineFromIssuedAt`: a certificate expires a year less a day after it is issued. As date-fns
 * `addYears`, 29 February moves to 28 February, so it expires on the 27th.
 */
export function deadlineFrom(issuedAt: Date): Date {
  const deadline = new Date(issuedAt);
  const day = deadline.getUTCDate();
  deadline.setUTCDate(1);
  deadline.setUTCFullYear(deadline.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(deadline.getUTCFullYear(), deadline.getUTCMonth() + 1, 0)).getUTCDate();
  deadline.setUTCDate(Math.min(day, lastDay) - 1);
  return deadline;
}

/** saferp `Certificate.issuedAt` of a record: its earliest Part 1 completion date. */
export const recordIssuedAt = (record: RecordWithRows) => earliestCompletion(recordRows(record).inspectionItems);

/** When a record's certificate expires, by saferp's rule; null without a readable Part 1 completion date. */
export function recordDeadline(record: RecordWithRows): Date | null {
  const issuedAt = recordIssuedAt(record);
  return issuedAt && deadlineFrom(issuedAt);
}
