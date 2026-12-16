import { AuthAuditEvent } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

import { AuditCountQuery, AuditCursor, AuditQuery } from '../shared/audit';
import { CountResponse } from '../shared/count';
import { ListCursorResponse } from '../shared/listCursor';
import { AuthApiError } from './errors';

export const AuthAuditPageResponse = ListCursorResponse(AuthAuditEvent, AuditCursor);
export type AuthAuditPageResponse = z.infer<typeof AuthAuditPageResponse>;

export const internalAuditContract = buildContract((c) =>
  c
    .prefix('internal/audit')
    .parse((p) =>
      p.error
        .object(400, AuthApiError)
        .error.object(401, AuthApiError)
        .error.object(503, AuthApiError)
        .error.object(500, AuthApiError),
    )
    .endpoints({
      listAuthAudit: (e) =>
        e
          .method('GET')
          .path('/authentication')
          .prepare((p) => p.query(AuditQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthAuditPageResponse)),
      countAuthAudit: (e) =>
        e
          .method('GET')
          .path('/authentication/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountResponse)),
    }),
);
