import { z } from 'zod';

import { JobProgress } from './JobProgress';

export const TenderJobSubmitResult = z.object({
  jobId: z.string(),
});

export type TenderJobSubmitResult = z.infer<typeof TenderJobSubmitResult>;

/** saferp `TenderJobProgressResult`, plus the parser report, how the job read its files and adoption state. */
export const TenderJobProgressResult = JobProgress.pick({
  contractId: true,
  currentPhase: true,
  documentName: true,
  errorMessage: true,
  jobId: true,
  pagesProcessed: true,
  status: true,
  totalPages: true,
  files: true,
  result: true,
  action: true,
  models: true,
  modelFallback: true,
  rerunOf: true,
  config: true,
  selectedPages: true,
  adoptedAt: true,
  createdAt: true,
});

export type TenderJobProgressResult = z.infer<typeof TenderJobProgressResult>;
