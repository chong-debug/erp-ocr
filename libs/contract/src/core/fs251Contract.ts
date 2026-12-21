import {
  DefectItem,
  Fs251DecisionAction,
  Fs251ExtractionMode,
  Fs251JobProgressResult,
  Fs251JobSubmitResult,
  Fs251RecordResult,
  InspectionItem,
  InstallationWorkItem,
  LocationType,
} from '@erp-ocr/schema';
import { A, blob, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { SimpleResult } from './common';
import { CoreApiError } from './errors';
import { OpenRouterBudget } from './openRouter';

export const Fs251JobQuery = z.object({
  type: z.enum(['in-progress', 'done']),
  contractId: objectId().optional(),
});
export type Fs251JobQuery = z.infer<typeof Fs251JobQuery>;

export const Fs251RecordQuery = z.object({ contractId: objectId() });
export type Fs251RecordQuery = z.infer<typeof Fs251RecordQuery>;

/** `contractualLocation` is required to approve and ignored otherwise. */
export const Fs251DecisionBody = z.object({
  action: Fs251DecisionAction,
  contractualLocation: objectId().nullish(),
  /** 類別: the sublocation's type; required to approve. */
  type: LocationType.optional(),
  note: z.string().trim().max(2000).default(''),
});
export type Fs251DecisionBody = z.infer<typeof Fs251DecisionBody>;

/** The scanned fields to correct; at least one. An empty serial number clears it. */
export const Fs251CorrectionBody = z
  .object({
    serial: z.string().trim().max(40).nullable().optional(),
    client: z.string().trim().min(1).max(500).optional(),
    premises: z.string().trim().min(1).max(1000).optional(),
    companyName: z.string().trim().max(300).nullable().optional(),
    /** saferp's Part 1–3 rows, edited: each array given replaces the record's. */
    inspectionItems: z.array(InspectionItem).max(200).optional(),
    installationWorks: z.array(InstallationWorkItem).max(200).optional(),
    defects: z.array(DefectItem).max(200).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Change at least one field.');
export type Fs251CorrectionBody = z.infer<typeof Fs251CorrectionBody>;

export const Fs251GeographyBody = z.object({ evidenceId: z.string().min(1), candidateId: z.string().min(1) });
export type Fs251GeographyBody = z.infer<typeof Fs251GeographyBody>;

export const Fs251VisionModelBody = z.object({ model: z.string().trim().min(1).max(200).nullable() });
export type Fs251VisionModelBody = z.infer<typeof Fs251VisionModelBody>;

/** The OpenRouter key's funds; see `OpenRouterBudget`. */
export const Fs251VisionBudget = OpenRouterBudget;
export type Fs251VisionBudget = OpenRouterBudget;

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
          .prepare((p) => p.query(Fs251JobQuery).annotate<[query: A]>())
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

      deleteJobProgress: (e) =>
        e
          .method('DELETE')
          .summary('Delete an FS251 job; its records and files stay')
          .path('/jobs/:jobId/progress')
          .prepare((p) => p.param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, SimpleResult)),

      listRecords: (e) =>
        e
          .method('GET')
          .summary("List a contract's FS251 records, by file name and page")
          .path('/records')
          .prepare((p) => p.query(Fs251RecordQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(Fs251RecordResult))),

      decideRecord: (e) =>
        e
          .method('POST')
          .summary("Approve, reject or reopen an FS251 record's match")
          .description('Needs a confirmed location list; the decision holds until the list is confirmed again.')
          .path('/records/:_id/decision')
          .prepare((p) => p.param('_id', objectId()).body.json(Fs251DecisionBody).annotate<[id: A, body: A]>())
          .parse((p) => p.success.object(200, Fs251RecordResult)),

      correctRecord: (e) =>
        e
          .method('PATCH')
          .summary("Correct an FS251 record's scanned serial number, client, address or Part 1–3 rows")
          .description(
            'Keeps the scanned values. A record that is accepted or rejected must be reopened before its serial number, client or address is corrected; its rows can be corrected in any standing, and its filed certificate follows. A new address is matched again.',
          )
          .path('/records/:_id')
          .prepare((p) => p.param('_id', objectId()).body.json(Fs251CorrectionBody).annotate<[id: A, body: A]>())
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
          .prepare((p) => p.query(Fs251RecordQuery).annotate<[query: A]>())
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
