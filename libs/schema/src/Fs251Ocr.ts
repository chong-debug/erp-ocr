import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { JobProgressStatus } from './JobProgress';

/** `local` runs free local OCR only; `vision` also makes paid vision-model calls. */
export const Fs251ExtractionMode = z.enum(['local', 'vision']);
export type Fs251ExtractionMode = z.infer<typeof Fs251ExtractionMode>;

/** An FS251 extraction job, with the saferp `JobProgress` states. */
export const Fs251JobProgress = z.object({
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
  mode: Fs251ExtractionMode,
  visionModel: z.string().nullable().describe('Set for vision jobs: the model chosen when the job was submitted'),
  recordCount: z.number().int().nonnegative(),
  submittedBy: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Fs251JobProgress = z.infer<typeof Fs251JobProgress>;

export const Fs251JobProgressResult = Fs251JobProgress.omit({ _id: true, submittedBy: true, updatedAt: true });
export type Fs251JobProgressResult = z.infer<typeof Fs251JobProgressResult>;

/**
 * What happened to one uploaded file: stored, stored as a newer version of a file with the same name, or skipped
 * because the contract already has this exact file (as its current or an earlier version).
 */
export const Fs251UploadAction = z.enum(['uploaded', 'new_version', 'duplicate', 'duplicate_archived']);
export type Fs251UploadAction = z.infer<typeof Fs251UploadAction>;

export const Fs251UploadReceipt = z.object({
  filename: z.string(),
  file: objectId(),
  action: Fs251UploadAction,
});
export type Fs251UploadReceipt = z.infer<typeof Fs251UploadReceipt>;

/** `jobId` is null when every file was a duplicate, so there was nothing new to read. */
export const Fs251JobSubmitResult = z.object({
  jobId: z.string().nullable(),
  receipts: z.array(Fs251UploadReceipt),
});
export type Fs251JobSubmitResult = z.infer<typeof Fs251JobSubmitResult>;
