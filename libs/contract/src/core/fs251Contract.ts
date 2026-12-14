import {
  Fs251DecisionAction,
  Fs251ExtractionMode,
  Fs251JobProgressResult,
  Fs251JobSubmitResult,
  Fs251RecordResult,
} from '@erp-ocr/schema';
import { A, blob, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { CoreApiError } from './errors';

export const Fs251JobListQuery = z.object({
  type: z.enum(['in-progress', 'done']),
  contractId: objectId().optional(),
});
export type Fs251JobListQuery = z.infer<typeof Fs251JobListQuery>;

export const Fs251RecordListQuery = z.object({ contractId: objectId() });
export type Fs251RecordListQuery = z.infer<typeof Fs251RecordListQuery>;

/** `contractualLocation` is required to approve and ignored otherwise. */
export const Fs251DecisionBody = z.object({
  action: Fs251DecisionAction,
  contractualLocation: objectId().nullish(),
  note: z.string().trim().max(2000).default(''),
});
export type Fs251DecisionBody = z.infer<typeof Fs251DecisionBody>;

export const Fs251GeographyBody = z.object({ evidenceId: z.string().min(1), candidateId: z.string().min(1) });
export type Fs251GeographyBody = z.infer<typeof Fs251GeographyBody>;

export const Fs251VisionModelBody = z.object({ model: z.string().trim().min(1).max(200).nullable() });
export type Fs251VisionModelBody = z.infer<typeof Fs251VisionModelBody>;

/** The OpenRouter key's funds in US dollars, as the spending check sees them. */
export const Fs251VisionBudget = z.object({
  status: z.enum(['not_configured', 'ready', 'unavailable']),
  remaining: z.number().nullable(),
  limit: z.number().nullable(),
  committed: z.number(),
  pending: z.number(),
  error: z.string().nullable(),
});
export type Fs251VisionBudget = z.infer<typeof Fs251VisionBudget>;

/** Whether vision extraction can run: a configured key, the chosen model, the models to choose from and the funds. */
export const Fs251VisionSettingsResult = z.object({
  configured: z.boolean(),
  model: z.string().nullable(),
  models: z.array(z.object({ id: z.string(), name: z.string() })),
  budget: Fs251VisionBudget,
  /** Why the model list could not be read. */
  error: z.string().nullable(),
});
export type Fs251VisionSettingsResult = z.infer<typeof Fs251VisionSettingsResult>;

/**
 * FS251 certificate extraction, ported from the SAIF OCR PoC and shaped like `tenderContract`: upload files to queue a
 * job, follow it, then review the records it extracted.
 */
export const fs251Contract = buildContract((c) =>
  c
    .prefix('/fs251')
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
          .summary('Upload FS251 files and queue their extraction')
          .description(
            'Files the contract already has are not stored again; their current versions are read again. Without new or current files no job is created and `jobId` is null.',
          )
          .path('/jobs')
          .prepare((p) =>
            p
              ._()
              .body.formData.fields(z.object({ contractId: objectId(), mode: Fs251ExtractionMode }))
              .body.formData.files(z.object({ file: z.array(blob()) }))
              .annotate<[fields: A, file: A]>(),
          )
          .parse((p) => p.success.object(202, Fs251JobSubmitResult)),

      listJobs: (e) =>
        e
          .method('GET')
          .summary('List FS251 jobs, newest first')
          .path('/jobs')
          .prepare((p) => p.query(Fs251JobListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(Fs251JobProgressResult))),

      getJobProgress: (e) =>
        e
          .method('GET')
          .summary('Get the progress of an FS251 job')
          .path('/jobs/:jobId/progress')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, Fs251JobProgressResult)),

      resumeJob: (e) =>
        e
          .method('POST')
          .summary('Queue a failed FS251 job again')
          .path('/jobs/:jobId/resume')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(202, Fs251JobProgressResult)),

      listRecords: (e) =>
        e
          .method('GET')
          .summary("List a contract's FS251 records, by file name and page")
          .path('/records')
          .prepare((p) => p.query(Fs251RecordListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(Fs251RecordResult))),

      decideRecord: (e) =>
        e
          .method('POST')
          .summary("Approve, reject or reopen an FS251 record's match")
          .description('Needs a confirmed location list; the decision holds until the list is confirmed again.')
          .path('/records/:_id/decision')
          .prepare((p) => p.param('_id', objectId()).body.json(Fs251DecisionBody).annotate<[id: A, body: A]>())
          .parse((p) => p.success.object(200, Fs251RecordResult)),

      selectRecordGeography: (e) =>
        e
          .method('POST')
          .summary("Choose an address candidate for an FS251 record's premises")
          .path('/records/:_id/geography')
          .prepare((p) => p.param('_id', objectId()).body.json(Fs251GeographyBody).annotate<[id: A, body: A]>())
          .parse((p) => p.success.object(200, Fs251RecordResult)),

      exportRecords: (e) =>
        e
          .method('GET')
          .summary("Download a contract's FS251 audit export as JSON")
          .path('/export')
          .prepare((p) => p.query(Fs251RecordListQuery).annotate<[query: A]>())
          .parse((p) => p.success.file(200)),

      getVisionSettings: (e) =>
        e
          .method('GET')
          .summary('Get the FS251 vision model, the models to choose from and the OpenRouter funds')
          .path('/vision')
          .parse((p) => p.success.object(200, Fs251VisionSettingsResult)),

      setVisionModel: (e) =>
        e
          .method('PUT')
          .summary('Choose or clear the FS251 vision model')
          .path('/vision/model')
          .prepare((p) => p.body.json(Fs251VisionModelBody).annotate<[body: A]>())
          .parse((p) => p.success.object(200, Fs251VisionSettingsResult)),
    }),
);
