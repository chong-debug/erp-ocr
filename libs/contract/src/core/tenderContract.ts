import {
  ContractualLocation,
  DraftContractualLocation,
  TenderColumnKeyword,
  TenderJobAction,
  TenderJobProgressResult,
  TenderJobSubmitResult,
  TenderKeyword,
  TenderTemplateRanking,
} from '@erp-ocr/schema';
import { A, blob, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { SimpleResult } from './common';
import { CoreApiError } from './errors';
import { OpenRouterBudget, OpenRouterModelOption } from './openRouter';

export const TenderPatchDraftLocationsBody = z.object({
  locations: z.array(DraftContractualLocation).min(1),
});
export type TenderPatchDraftLocationsBody = z.infer<typeof TenderPatchDraftLocationsBody>;

export const TenderPatchDraftLocationsResult = z.object({
  locations: z.array(DraftContractualLocation),
});
export type TenderPatchDraftLocationsResult = z.infer<typeof TenderPatchDraftLocationsResult>;

export const TenderJobDraftLocationsResult = z.object({
  locations: z.array(DraftContractualLocation),
});
export type TenderJobDraftLocationsResult = z.infer<typeof TenderJobDraftLocationsResult>;

export const TenderAdoptJobResult = z.object({
  locations: z.array(ContractualLocation),
});
export type TenderAdoptJobResult = z.infer<typeof TenderAdoptJobResult>;

/**
 * An upload parses with the table templates (`parse`), or has a model find and read every schedule page (`ai`).
 * `learn` and `direct` are re-runs of a parsed job.
 */
export const TenderSubmitAction = TenderJobAction.extract(['parse', 'ai']);
export type TenderSubmitAction = z.infer<typeof TenderSubmitAction>;

export const TenderSubmitFields = z.object({
  contractId: objectId(),
  action: TenderSubmitAction.default('parse'),
  /**
   * Paid, with `parse`: a model also finds pages no keyword finds, learns tables no template fits and reads schedules
   * that are not tables. Off unless sent as `true`.
   */
  autoExtract: z.enum(['true', 'false']).default('false'),
});
export type TenderSubmitFields = z.infer<typeof TenderSubmitFields>;

/**
 * A re-run of a finished job; it becomes a new job, so the earlier job's drafts are kept. `pages` replaces keyword
 * discovery with chosen physical pages.
 */
export const TenderRerunBody = z.object({
  action: TenderJobAction,
  pages: z.array(z.number().int().positive()).min(1).max(80).optional(),
});
export type TenderRerunBody = z.infer<typeof TenderRerunBody>;

export const TenderAiSettingsQuery = z.object({
  /** Read the model list and the key's funds again instead of using the cached ones. */
  refresh: z.enum(['true', 'false']).optional(),
});
export type TenderAiSettingsQuery = z.infer<typeof TenderAiSettingsQuery>;

/** Each model may be chosen or cleared with null; a missing field keeps the current choice. */
export const TenderAiModelsBody = z.object({
  discoveryModel: z.string().trim().min(1).max(200).nullable().optional(),
  extractionModel: z.string().trim().min(1).max(200).nullable().optional(),
});
export type TenderAiModelsBody = z.infer<typeof TenderAiModelsBody>;

/** Whether paid tender steps can run: the key, both chosen models, the models to choose from and the funds. */
export const TenderAiSettingsResult = z.object({
  configured: z.boolean(),
  discoveryModel: z.string().nullable(),
  extractionModel: z.string().nullable(),
  /** Text-capable models, for finding schedule pages. */
  discoveryModels: z.array(OpenRouterModelOption),
  /** Image-capable models, for learning structures and reading rows. */
  extractionModels: z.array(OpenRouterModelOption),
  allowedFamilies: z.array(z.string()),
  budget: OpenRouterBudget,
  /** Why the model list could not be read. */
  error: z.string().nullable(),
});
export type TenderAiSettingsResult = z.infer<typeof TenderAiSettingsResult>;

/** The tender keyword list: each keyword is a printed column header and the location column it names. */
export const TenderKeywordsResult = z.array(TenderKeyword);
export type TenderKeywordsResult = z.infer<typeof TenderKeywordsResult>;

export const TenderKeywordBody = TenderColumnKeyword;
export type TenderKeywordBody = z.infer<typeof TenderKeywordBody>;

/** Keyword discovery over a job's files, with the current keywords and templates, for choosing pages. */
export const TenderJobPagesResult = z.object({
  indexedPages: z.number().int().nonnegative(),
  lowTextPages: z.array(z.number().int().positive()),
  pages: z.array(
    z.object({
      page: z.number().int().positive(),
      selected: z.boolean(),
      reason: z.string(),
      matchedKeywords: z.array(z.string()),
      supportingKeywords: z.array(z.string()),
      excludedKeywords: z.array(z.string()),
      rankings: z.array(TenderTemplateRanking),
    }),
  ),
});
export type TenderJobPagesResult = z.infer<typeof TenderJobPagesResult>;

export const TenderJobListQuery = z.object({
  type: z.enum(['in-progress', 'done']),
  contractId: objectId().optional(),
});
export type TenderJobListQuery = z.infer<typeof TenderJobListQuery>;

/**
 * Tender PDF extraction into draft contractual locations; follows saferp `tenderContract`.
 * `resumeJob` and `adoptJobDraftLocations` replace saferp's OCR-server sync and client-side location upload;
 * `rerunJob` and the AI settings endpoints add the PoC's paid tender steps.
 */
export const tenderContract = buildContract((c) =>
  c
    .prefix('/tender')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError)
        .error.object(409, CoreApiError)
        .error.object(413, CoreApiError),
    )
    .endpoints({
      submitJob: (e) =>
        e
          .method('POST')
          .summary('Upload tender PDFs and queue location extraction')
          .description('`ai` makes paid model requests with the chosen tender models.')
          .path('/jobs')
          .prepare((p) =>
            p
              ._()
              .body.formData.fields(TenderSubmitFields)
              .body.formData.files(z.object({ file: z.array(blob()) }))
              .annotate<[fields: A, file: A]>(),
          )
          .parse((p) => p.success.object(202, TenderJobSubmitResult)),

      getJobProgress: (e) =>
        e
          .method('GET')
          .summary('Get the progress of a tender job')
          .path('/jobs/:jobId/progress')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, TenderJobProgressResult)),

      deleteJobProgress: (e) =>
        e
          .method('DELETE')
          .summary('Delete a tender job with its drafts and uploads')
          .path('/jobs/:jobId/progress')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, SimpleResult)),

      getJobDraftLocations: (e) =>
        e
          .method('GET')
          .summary('List the draft locations a tender job extracted')
          .path('/jobs/:jobId/draft-locations')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, TenderJobDraftLocationsResult)),

      patchJobDraftLocations: (e) =>
        e
          .method('PATCH')
          .summary('Correct draft locations of a tender job')
          .description(
            'Only the editable fields change; identity, job, contract, source and geocoding fields are kept.',
          )
          .path('/jobs/:jobId/draft-locations')
          .prepare((p) =>
            p.param('jobId', z.string()).body.json(TenderPatchDraftLocationsBody).annotate<[jobId: A, body: A]>(),
          )
          .parse((p) => p.success.object(200, TenderPatchDraftLocationsResult)),

      listJobs: (e) =>
        e
          .method('GET')
          .summary('List tender jobs, newest first')
          .path('/jobs')
          .prepare((p) => p.query(TenderJobListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(TenderJobProgressResult))),

      resumeJob: (e) =>
        e
          .method('POST')
          .summary('Queue a failed tender job again')
          .path('/jobs/:jobId/resume')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(202, TenderJobProgressResult)),

      approveModelFallback: (e) =>
        e
          .method('POST')
          .summary('Queue a failed tender job again with its discovery model as the extraction model')
          .description(
            'Only for a job whose extraction model gave no answer (`modelFallback` pending). Answers already received are reused.',
          )
          .path('/jobs/:jobId/model-fallback')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(202, TenderJobProgressResult)),

      rerunJob: (e) =>
        e
          .method('POST')
          .summary('Queue a re-run of a finished tender job as a new job')
          .description(
            "The new job shares the earlier job's files and keeps that job's drafts. `parse` is free; `learn`, `direct` and `ai` are paid. `direct` needs an earlier job that found a page that is not a table.",
          )
          .path('/jobs/:jobId/rerun')
          .prepare((p) => p.param('jobId', z.string()).body.json(TenderRerunBody).annotate<[jobId: A, body: A]>())
          .parse((p) => p.success.object(202, TenderJobSubmitResult)),

      getAiSettings: (e) =>
        e
          .method('GET')
          .summary('Get the tender models, the models to choose from and the OpenRouter funds')
          .path('/ai')
          .prepare((p) => p.query(TenderAiSettingsQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, TenderAiSettingsResult)),

      setAiModels: (e) =>
        e
          .method('PUT')
          .summary('Choose or clear the tender discovery and extraction models')
          .path('/ai/models')
          .prepare((p) => p.body.json(TenderAiModelsBody).annotate<[body: A]>())
          .parse((p) => p.success.object(200, TenderAiSettingsResult)),

      getJobPages: (e) =>
        e
          .method('GET')
          .summary("Discover schedule pages in a job's files with the current keywords")
          .path('/jobs/:jobId/pages')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, TenderJobPagesResult)),

      listKeywords: (e) =>
        e
          .method('GET')
          .summary('List the tender keywords and the location columns they point to')
          .path('/keywords')
          .parse((p) => p.success.object(200, TenderKeywordsResult)),

      addKeyword: (e) =>
        e
          .method('POST')
          .summary('Add a keyword for a location column')
          .description('Every contract uses the list. A keyword already listed for the column is kept as it is.')
          .path('/keywords')
          .prepare((p) => p.body.json(TenderKeywordBody).annotate<[body: A]>())
          .parse((p) => p.success.object(200, TenderKeywordsResult)),

      removeKeyword: (e) =>
        e
          .method('POST')
          .summary('Remove a keyword from a location column')
          .description('A removed built-in or learned keyword stays removed; a model does not add it again.')
          .path('/keywords/remove')
          .prepare((p) => p.body.json(TenderKeywordBody).annotate<[body: A]>())
          .parse((p) => p.success.object(200, TenderKeywordsResult)),

      adoptJobDraftLocations: (e) =>
        e
          .method('POST')
          .summary("Replace the contract's locations with a job's drafts")
          .description('Clears any earlier confirmation; the new list must be confirmed again.')
          .path('/jobs/:jobId/adopt')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, TenderAdoptJobResult)),
    }),
);
