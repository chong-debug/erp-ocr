import { z } from 'zod';

/** Schemas for the standalone SAIF OCR PoC server; they describe its JSON, not this project's API. */

export const OcrContract = z.object({
  id: z.string(),
  number: z.string().nullish(),
  title: z.string(),
  confirmed: z.number().nullish(),
});
export type OcrContract = z.infer<typeof OcrContract>;

/** The PoC takes the contract number as `id`. */
export const OcrContractInit = z.object({ id: z.string().min(1), title: z.string().min(1) });
export type OcrContractInit = z.infer<typeof OcrContractInit>;

export const OcrJob = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  progress: z.string().nullish(),
  error: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string().nullish(),
  payload: z.string().optional(),
});
export type OcrJob = z.infer<typeof OcrJob>;

export const OcrDocument = z.object({
  id: z.string(),
  kind: z.string(),
  original_name: z.string(),
  source: z.string(),
  version: z.number(),
  active: z.number(),
  created_at: z.string(),
  processed_at: z.string().nullish(),
});
export type OcrDocument = z.infer<typeof OcrDocument>;

export const OcrLocation = z.object({
  id: z.string(),
  item: z.string(),
  name: z.string(),
  region: z.string().default(''),
  structureId: z.string().nullish(),
  warnings: z.array(z.string()).default([]),
});
export type OcrLocation = z.infer<typeof OcrLocation>;

export const OcrTenderReport = z.object({
  source: z.string().optional(),
  status: z.string().optional(),
  locations: z.array(OcrLocation).default([]),
  warnings: z.array(z.string()).default([]),
  failedPages: z.array(z.number()).default([]),
  nonTablePages: z.array(z.number()).default([]),
});
export type OcrTenderReport = z.infer<typeof OcrTenderReport>;

export const OcrTenderRun = z.object({
  id: z.string(),
  created_at: z.string(),
  status: z.string(),
  report: OcrTenderReport,
});
export type OcrTenderRun = z.infer<typeof OcrTenderRun>;

export const OcrObservation = z.object({
  id: z.string(),
  source: z.string(),
  page: z.number(),
  endPage: z.number().optional(),
  serial: z.string().nullable(),
  premises: z.string(),
  client: z.string(),
  method: z.string(),
  warnings: z.array(z.string()).default([]),
  superseded: z.boolean().optional(),
  match: z.object({ status: z.string() }).nullish(),
});
export type OcrObservation = z.infer<typeof OcrObservation>;

export const OcrStateQuery = z.object({ contractId: z.string() });
export type OcrStateQuery = z.infer<typeof OcrStateQuery>;

export const OcrState = z.object({
  contract: OcrContract.nullish(),
  activeTasks: z.array(OcrJob.partial({ created_at: true }).extend({ contract_id: z.string().optional() })),
  locations: z.array(OcrLocation),
  observations: z.array(OcrObservation),
  documents: z.array(OcrDocument),
  jobs: z.array(OcrJob),
  tenderRuns: z.array(OcrTenderRun),
  ai: z.object({ configured: z.boolean(), selections: z.record(z.string(), z.string().nullish()).nullish() }),
});
export type OcrState = z.infer<typeof OcrState>;

export const OcrUploadQuery = z.object({
  contractId: z.string(),
  kind: z.enum(['tender', 'certificates']),
  filename: z.string().min(1).max(255),
});
export type OcrUploadQuery = z.infer<typeof OcrUploadQuery>;

export const OcrUploadResult = z.object({
  action: z.string(),
  message: z.string().optional(),
  document: OcrDocument,
});
export type OcrUploadResult = z.infer<typeof OcrUploadResult>;

export const OcrTenderJobInit = z.object({
  kind: z.literal('tender'),
  contractId: z.string(),
  sources: z.array(z.string()).min(1),
  tender: z.object({ action: z.literal('parse') }),
});
export type OcrTenderJobInit = z.infer<typeof OcrTenderJobInit>;

/** `referenceOnly` runs free local OCR; otherwise the PoC makes paid vision-model calls with `models`. */
export const OcrCertificateJobInit = z.object({
  kind: z.literal('certificates'),
  contractId: z.string(),
  sources: z.array(z.string()).min(1),
  limit: z.number().int().positive(),
  pageLimit: z.number().int().positive(),
  referenceOnly: z.boolean(),
  models: z.object({ fs251Vision: z.string() }).optional(),
});
export type OcrCertificateJobInit = z.infer<typeof OcrCertificateJobInit>;

export const OcrJobInit = z.discriminatedUnion('kind', [OcrTenderJobInit, OcrCertificateJobInit]);
export type OcrJobInit = z.infer<typeof OcrJobInit>;

export const OcrJobQueued = z.object({ id: z.string() });
export type OcrJobQueued = z.infer<typeof OcrJobQueued>;

export const OcrContractRef = z.object({ contractId: z.string() });
export type OcrContractRef = z.infer<typeof OcrContractRef>;

export const OcrOkResult = z.object({ ok: z.boolean() });
export type OcrOkResult = z.infer<typeof OcrOkResult>;

/** The PoC reports every handled failure as `{ error }`. */
export const OcrPocErrorRes = z.object({ error: z.string() });
export type OcrPocErrorRes = z.infer<typeof OcrPocErrorRes>;
