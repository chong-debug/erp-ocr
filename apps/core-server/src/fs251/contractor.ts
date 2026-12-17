import type { Fs251Record } from '@erp-ocr/schema';

const sameName = (a: string, b: string) =>
  a.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase() ===
  b.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** The person who signed the certificate, as the vision model read it. */
export function authorizedSignatory(record: Pick<Fs251Record, 'vision'>): string | null {
  return record.vision?.response.certificate?.signing.signatoryName ?? null;
}

/**
 * saferp `companyName`: the registered contractor. A person's correction wins. Otherwise the contractor box of the
 * form, unless it only repeats the authorized signatory: contractors often write the signatory's name there, which is
 * a person, not the company.
 */
export function companyName(record: Pick<Fs251Record, 'vision' | 'corrections'>): string | null {
  const corrected = (record.corrections ?? []).findLast((correction) => correction.field === 'companyName');
  if (corrected) return corrected.to;
  const contractor = record.vision?.response.certificate?.contractor.name ?? null;
  const signatory = authorizedSignatory(record);
  if (contractor === null || (signatory !== null && sameName(contractor, signatory))) return null;
  return contractor;
}
