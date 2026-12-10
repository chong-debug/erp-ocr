import { type A, buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

import {
  OcrContract,
  OcrContractInit,
  OcrContractRef,
  OcrJobInit,
  OcrJobQueued,
  OcrOkResult,
  OcrPocErrorRes,
  OcrStateQuery,
  OcrState,
  OcrUploadQuery,
  OcrUploadResult,
} from '../schemas/ocrPoc';

/**
 * Endpoints of the standalone SAIF OCR PoC server that the OCR page uses.
 *
 * The PoC refuses writes without `X-Poc-Request: 1`, answers handled failures with `{ error }` and returns no other
 * error statuses than those declared here; the fallback catches the dev proxy's empty 5xx when the PoC is down.
 */
export const ocrPocContract = buildContract((c) =>
  c
    .parse((p) =>
      p.error
        .object(400, OcrPocErrorRes)
        .error.object(403, OcrPocErrorRes)
        .error.object(404, OcrPocErrorRes)
        .error.object(409, OcrPocErrorRes)
        .fallback.text(),
    )
    .endpoints({
      getContracts: (e) =>
        e
          .method('GET')
          .path('/contracts')
          .prepare((p) => p._().annotate<[]>())
          .parse((p) => p.success.object(200, z.array(OcrContract))),

      createContract: (e) =>
        e
          .method('POST')
          .path('/contracts')
          .prepare((p) =>
            p.constHeaders({ 'X-Poc-Request': '1' }).body.json(OcrContractInit).annotate<[contractInit: A]>(),
          )
          .parse((p) => p.success.object(201, OcrContract)),

      confirmLocations: (e) =>
        e
          .method('POST')
          .path('/contracts/confirm')
          .prepare((p) =>
            p.constHeaders({ 'X-Poc-Request': '1' }).body.json(OcrContractRef).annotate<[contractRef: A]>(),
          )
          .parse((p) => p.success.object(200, OcrOkResult)),

      getState: (e) =>
        e
          .method('GET')
          .path('/state')
          .prepare((p) => p.query(OcrStateQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, OcrState)),

      // A new file or version answers 201; an unchanged file answers 200 with the same body.
      uploadDocument: (e) =>
        e
          .method('POST')
          .path('/uploads')
          .prepare((p) =>
            p
              .constHeaders({ 'X-Poc-Request': '1' })
              .query(OcrUploadQuery)
              .body.binary()
              .annotate<[query: A, file: A]>(),
          )
          .parse((p) => p.success.object(201, OcrUploadResult).error.object(200, OcrUploadResult)),

      queueJob: (e) =>
        e
          .method('POST')
          .path('/jobs')
          .prepare((p) => p.constHeaders({ 'X-Poc-Request': '1' }).body.json(OcrJobInit).annotate<[jobInit: A]>())
          .parse((p) => p.success.object(202, OcrJobQueued)),

      resumeJob: (e) =>
        e
          .method('POST')
          .path('/jobs/:jobId/resume')
          .prepare((p) => p.constHeaders({ 'X-Poc-Request': '1' }).param('jobId', z.string()).annotate<[jobId: A]>())
          .parse((p) => p.success.object(200, OcrOkResult)),

      adoptTenderRun: (e) =>
        e
          .method('POST')
          .path('/tender-runs/:runId/adopt')
          .prepare((p) =>
            p
              .constHeaders({ 'X-Poc-Request': '1' })
              .param('runId', z.string())
              .body.json(OcrContractRef)
              .annotate<[runId: A, contractRef: A]>(),
          )
          .parse((p) => p.success.object(200, OcrOkResult)),
    }),
);
