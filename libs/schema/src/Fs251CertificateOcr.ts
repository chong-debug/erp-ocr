import { z } from 'zod';

/** A printed value as read, or null when the field is blank or unreadable. */
const printed = () => z.string().nullable();

const installation = () => ({ code: printed(), type: printed(), installationLocation: printed() });

/** How much of a Part's table was read. */
export const Fs251TableStatus = z.enum(['complete', 'partial', 'unreadable', 'not_on_form', 'not_processed']);
export type Fs251TableStatus = z.infer<typeof Fs251TableStatus>;

/** A row of Part 1, Annual Inspection: one installation, its condition and the inspection's completion and due dates. */
export const Fs251Part1Row = z.object({
  ...installation(),
  condition: printed(),
  completionDate: printed(),
  dueDate: printed(),
});
export type Fs251Part1Row = z.infer<typeof Fs251Part1Row>;

/** A row of Part 2, installation, maintenance, repair or inspection work. */
export const Fs251Part2Row = z.object({
  ...installation(),
  natureOfWork: printed(),
  condition: printed(),
  completionDate: printed(),
  notificationReference: printed(),
});
export type Fs251Part2Row = z.infer<typeof Fs251Part2Row>;

/** A row of Part 3, Defects; `majorDefect` is the printed "*" mark. */
export const Fs251Part3Row = z.object({
  ...installation(),
  description: printed(),
  majorDefect: z.boolean().nullable(),
  comment: printed(),
  notificationReference: printed(),
});
export type Fs251Part3Row = z.infer<typeof Fs251Part3Row>;

/** A Part's table: how much of it was read and its rows in printed order. */
export const fs251Table = <Row extends z.ZodType>(row: Row) =>
  z.object({ status: Fs251TableStatus, rows: z.array(row) });

/** The three Parts of an FS251 certificate, with the field names saferp's certificate rows are mapped from. */
export const Fs251CertificateParts = z.object({
  part1AnnualInspection: fs251Table(Fs251Part1Row),
  part2Works: fs251Table(Fs251Part2Row),
  part3Defects: fs251Table(Fs251Part3Row),
});
export type Fs251CertificateParts = z.infer<typeof Fs251CertificateParts>;

/**
 * What local OCR (tesseract) read from an FS251 certificate page beyond its serial, client and premises: the Part 1–3
 * tables, cell by cell from the form's ruled grid, and the contractor and signing boxes by their printed labels.
 * Values are as printed; problems found while reading, such as a due date that does not follow its completion date,
 * are in `warnings`.
 */
export const Fs251CertificateOcr = z.object({
  method: z.string().describe('The reading method and its version'),
  /** The angle the page was turned by before reading, in degrees, to make its ruled lines level. */
  skewDegrees: z.number(),
  parts: Fs251CertificateParts,
  contractor: z.object({ name: printed(), registrationNumbers: z.array(z.string()) }),
  signing: z.object({ signatoryName: printed(), date: printed() }),
  warnings: z.array(z.string()),
});
export type Fs251CertificateOcr = z.infer<typeof Fs251CertificateOcr>;
