import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { TenderConfig } from './TenderTableTemplate';

/** saferp OCR job states; jobs that are not `done` are listed as in progress. */
export const JobProgressStatus = z.enum(['queued', 'processing', 'done', 'failed']);

export type JobProgressStatus = z.infer<typeof JobProgressStatus>;

/** Review state of a finished extraction, as reported by the table parser. */
export const TenderResultStatus = z.enum(['review_required', 'action_required', 'incomplete']);

export type TenderResultStatus = z.infer<typeof TenderResultStatus>;

/**
 * How a tender job reads its PDFs, after the SAIF OCR PoC's tender actions.
 *
 * - `parse`: free; built-in and approved table templates read the PDF text. With the `autoExtract` setting it also
 *   learns and reads directly, as `direct` does, and is paid.
 * - `learn`: paid; as `parse`, and a model learns a draft template for each table no template fits.
 * - `direct`: paid; as `learn`, and a model reads the rows of schedules that are not tables.
 * - `ai`: paid; a model finds the schedule pages and reads each one from its image, with no template.
 */
export const TenderJobAction = z.enum(['parse', 'learn', 'direct', 'ai']);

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

/** How well one template fits a page section. */
export const TenderTemplateRanking = z.object({
  templateId: z.string(),
  version: z.number().int().positive(),
  score: z.number(),
  compatible: z.boolean(),
  reasons: z.array(z.string()),
});
export type TenderTemplateRanking = z.infer<typeof TenderTemplateRanking>;

/** One table section of a schedule page and how it was read, after the PoC's `SectionResult`. */
export const TenderSectionResult = z.object({
  page: z.number().int().positive(),
  section: z.number().int().positive(),
  /** `uncertain` until a template fits or a model classifies the section. */
  kind: z.enum(['table', 'non_table', 'uncertain']),
  templateId: z.string().nullable(),
  templateVersion: z.number().int().positive().nullable(),
  /** Whether the template is a draft learned by this job. */
  draft: z.boolean(),
  rows: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
  rankings: z.array(TenderTemplateRanking),
});
export type TenderSectionResult = z.infer<typeof TenderSectionResult>;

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
  sections: z.array(TenderSectionResult).default([]),
  /** Schedule pages a model classified as not a table; `direct` reads them. */
  nonTablePages: z.array(z.number().int().positive()).default([]),
  /** Draft templates this job learned. */
  draftTemplates: z.array(z.object({ templateId: z.string(), version: z.number().int().positive() })).default([]),
});

export type TenderJobResult = z.infer<typeof TenderJobResult>;

/** saferp `JobProgress`, extended with the uploaded files, parser report and adoption of the extracted drafts. */
export const JobProgress = z.object({
  _id: objectId(),
  contractId: objectId(),
  jobId: z.string(),
  /** saferp stores any status text (it also uses `rejected`); erp-ocr writes `JobProgressStatus` values. */
  status: z.string(),
  currentPhase: z.string(),
  documentName: z.string(),
  errorMessage: z.string().nullable(),
  pagesProcessed: z.number(),
  totalPages: z.number(),
  // erp-ocr additions, all optional or defaulted so saferp records still parse.
  files: z.array(objectId()).default([]).describe('UserFile IDs, in upload order'),
  result: TenderJobResult.nullable().default(null),
  action: TenderJobAction.default('parse'),
  models: TenderJobModels.default({ discovery: null, extraction: null }),
  modelFallback: TenderModelFallback.nullable().default(null),
  /** The job a re-run started from; its files are shared. */
  rerunOf: z.string().nullable().default(null),
  /** The keywords and auto-extract choice the job runs with; null for jobs from before the keyword list existed. */
  config: TenderConfig.nullable().default(null),
  /** Physical pages chosen by a person instead of keyword discovery; null to discover them. */
  selectedPages: z.array(z.number().int().positive()).nullable().default(null),
  adoptedAt: z.date().nullable().default(null).describe("Set when this job's drafts replaced the contract's locations"),
  submittedBy: objectId().nullish(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type JobProgress = z.infer<typeof JobProgress>;
