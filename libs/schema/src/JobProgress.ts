import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp OCR job states; jobs that are not `done` are listed as in progress. */
export const JobProgressStatus = z.enum(['queued', 'processing', 'done', 'failed']);

export type JobProgressStatus = z.infer<typeof JobProgressStatus>;

/** Review state of a finished extraction, as reported by the table parser. */
export const TenderResultStatus = z.enum(['review_required', 'action_required', 'incomplete']);

export type TenderResultStatus = z.infer<typeof TenderResultStatus>;

/**
 * How a tender job reads its PDFs, after the SAIF OCR PoC's tender actions.
 *
 * - `parse`: free; the built-in table templates read the PDF text.
 * - `ai`: paid; a model finds the schedule pages and reads each one from its image, with no template.
 */
export const TenderJobAction = z.enum(['parse', 'ai']);

export type TenderJobAction = z.infer<typeof TenderJobAction>;

/** The models a paid job was submitted with; a job keeps them when the shared settings change. */
export const TenderJobModels = z.object({
  discovery: z.string().nullable(),
  extraction: z.string().nullable(),
});

export type TenderJobModels = z.infer<typeof TenderJobModels>;

/**
 * An offer to replace an extraction model that gave no answer with the job's discovery model. The job fails with the
 * offer pending (`approvedAt` null); once approved it runs again with `to` as its extraction model.
 */
export const TenderModelFallback = z.object({
  from: z.string(),
  to: z.string(),
  /** The step that got no answer, such as `tender-discovery-refinement`. */
  stage: z.string(),
  approvedAt: z.date().nullable(),
});

export type TenderModelFallback = z.infer<typeof TenderModelFallback>;

export const TenderJobResult = z.object({
  status: TenderResultStatus,
  locationCount: z.number().int().nonnegative(),
  indexedPages: z.number().int().nonnegative(),
  selectedPages: z.array(z.number().int().positive()),
  failedPages: z.array(z.number().int().positive()),
  lowTextPages: z.array(z.number().int().positive()),
  warnings: z.array(z.string()),
  /** Paid model requests made, cached answers excluded. */
  requests: z.number().int().nonnegative().default(0),
});

export type TenderJobResult = z.infer<typeof TenderJobResult>;

/** saferp `JobProgress`, extended with the uploaded files, parser report and adoption of the extracted drafts. */
export const JobProgress = z.object({
  _id: objectId(),
  contractId: objectId(),
  jobId: z.string(),
  status: JobProgressStatus,
  currentPhase: z.string(),
  documentName: z.string(),
  errorMessage: z.string().nullable(),
  pagesProcessed: z.number(),
  totalPages: z.number(),
  files: z.array(objectId()).min(1).describe('UserFile IDs, in upload order'),
  result: TenderJobResult.nullable(),
  action: TenderJobAction.default('parse'),
  models: TenderJobModels.default({ discovery: null, extraction: null }),
  modelFallback: TenderModelFallback.nullable().default(null),
  /** The job a paid re-run started from; its files are shared. */
  rerunOf: z.string().nullable().default(null),
  adoptedAt: z.date().nullable().describe("Set when this job's drafts replaced the contract's locations"),
  submittedBy: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type JobProgress = z.infer<typeof JobProgress>;
