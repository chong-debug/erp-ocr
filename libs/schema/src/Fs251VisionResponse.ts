import { z } from 'zod';

/** A printed value as read, or null when the field is blank or unreadable. */
const printed = () => z.string().nullable();

const premises = z.object({
  addressLayout: z.enum(['structured', 'free_text', 'unknown']),
  addressText: printed(),
  block: printed(),
  building: printed().describe(
    'Name of the building with any premises inside it, such as a floor, room or store, as printed. For a free-text address, copied verbatim from addressText.',
  ),
  estateOrVillage: printed(),
  streetOrLot: printed(),
  district: printed(),
  territory: z.enum(['HK', 'K', 'NT']).nullable(),
});

const installation = () => ({ code: printed(), type: printed(), installationLocation: printed() });

const table = <Row extends z.ZodType>(row: Row) =>
  z.object({
    status: z.enum(['complete', 'partial', 'unreadable', 'not_on_form', 'not_processed']),
    rows: z.array(row),
  });

const certificate = z.object({
  identity: z.object({
    formNumber: printed(),
    printedRevision: printed().describe(
      'Revision identifier only. Omit the Rev. label and enclosing parentheses. Preserve the digits and slash exactly as printed, including leading zeros. Examples: (Rev. 1/2025) → 1/2025 and (Rev. 01/2012) → 01/2012.',
    ),
    serialNumber: printed(),
    fsdReference: printed(),
    printedPageNumber: printed(),
    printedPageCount: printed(),
  }),
  clientName: printed(),
  premises,
  classification: z.object({ buildingTypes: z.array(z.string()), licensedPremisesTypes: z.array(z.string()) }),
  parts: z.object({
    part1AnnualInspection: table(
      z.object({ ...installation(), condition: printed(), completionDate: printed(), dueDate: printed() }),
    ),
    part2Works: table(
      z.object({
        ...installation(),
        natureOfWork: printed(),
        condition: printed(),
        completionDate: printed(),
        notificationReference: printed(),
      }),
    ),
    part3Defects: table(
      z.object({
        ...installation(),
        description: printed(),
        majorDefect: z.boolean().nullable(),
        comment: printed(),
        notificationReference: printed(),
      }),
    ),
  }),
  contractor: z.object({
    name: printed(),
    registrationNumbers: z.array(z.string()),
    telephone: printed(),
    email: printed(),
    address: printed(),
  }),
  signing: z.object({
    signatoryName: printed(),
    date: printed(),
    signaturePresent: z.boolean().nullable(),
    stampPresent: z.boolean().nullable(),
    stampText: printed(),
  }),
  remarks: printed(),
  additionalFields: z.array(z.object({ label: z.string(), value: z.string() })),
  issues: z.array(
    z.object({
      field: z.string(),
      reason: z.enum(['unreadable', 'not_on_form', 'not_processed', 'ambiguous', 'conflict']),
    }),
  ),
});

/**
 * What the vision model returns for one FS251 page, ported from the SAIF OCR PoC (schema version 1.1.0). It is the
 * model's structured-output schema, so it stays structural; `validateFs251VisionResponse` checks the relations.
 */
export const Fs251VisionResponse = z.object({
  role: z.enum(['certificate', 'attachment', 'supporting', 'unrelated', 'uncertain']),
  reason: z.string(),
  certificate: certificate.nullable(),
});
export type Fs251VisionResponse = z.infer<typeof Fs251VisionResponse>;

/** A vision response whose parts contradict each other: the page needs review, not another run of the job. */
export class Fs251VisionContradiction extends Error {}

/** Reject a response whose parts contradict each other; returns it unchanged otherwise. */
export function validateFs251VisionResponse(response: Fs251VisionResponse): Fs251VisionResponse {
  const { certificate, role } = response;
  if ((role === 'certificate') !== (certificate !== null)) {
    throw new Fs251VisionContradiction('Only the certificate page role can carry a certificate object');
  }
  if (!certificate) return response;
  const { addressLayout, addressText, ...components } = certificate.premises;
  if (addressLayout === 'structured' && addressText !== null) {
    throw new Fs251VisionContradiction('Structured premises must use the printed address boxes');
  }
  if (addressLayout === 'free_text' && addressText === null && Object.values(components).some((v) => v !== null)) {
    throw new Fs251VisionContradiction('Free-text premises can only be split from their printed address');
  }
  for (const [name, part] of Object.entries(certificate.parts)) {
    if (part.rows.length > 0 && ['not_on_form', 'not_processed'].includes(part.status)) {
      throw new Fs251VisionContradiction(`${name} cannot have rows when its status is ${part.status}`);
    }
  }
  return response;
}
