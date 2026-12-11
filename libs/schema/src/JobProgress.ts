import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp OCR job states; jobs that are not `done` are listed as in progress. */
export const JobProgressStatus = z.enum(['queued', 'processing', 'done', 'failed']);

export type JobProgressStatus = z.infer<typeof JobProgressStatus>;

/** Review state of a finished extraction, as reported by the table parser. */
export const TenderResultStatus = z.enum(['review_required', 'action_required', 'incomplete']);

export type TenderResultStatus = z.infer<typeof TenderResultStatus>;

export const TenderJobResult = z.object({
  status: TenderResultStatus,
  locationCount: z.number().int().nonnegative(),
  indexedPages: z.number().int().nonnegative(),
  selectedPages: z.array(z.number().int().positive()),
  failedPages: z.array(z.number().int().positive()),
  lowTextPages: z.array(z.number().int().positive()),
  warnings: z.array(z.string()),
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
  adoptedAt: z.date().nullable().describe("Set when this job's drafts replaced the contract's locations"),
  submittedBy: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type JobProgress = z.infer<typeof JobProgress>;
