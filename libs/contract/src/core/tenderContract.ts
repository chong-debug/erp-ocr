import {
  ContractualLocation,
  DraftContractualLocation,
  TenderJobProgressResult,
  TenderJobSubmitResult,
} from '@erp-ocr/schema';
import { A, blob, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { SimpleResult } from './common';
import { CoreApiError } from './errors';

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

export const TenderJobListQuery = z.object({
  type: z.enum(['in-progress', 'done']),
  contractId: objectId().optional(),
});
export type TenderJobListQuery = z.infer<typeof TenderJobListQuery>;

/**
 * Tender PDF extraction into draft contractual locations; follows saferp `tenderContract`.
 * `resumeJob` and `adoptJobDraftLocations` replace saferp's OCR-server sync and client-side location upload.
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
          .path('/jobs')
          .prepare((p) =>
            p
              ._()
              .body.formData.fields(z.object({ contractId: objectId() }))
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
