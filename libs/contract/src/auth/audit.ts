import { AuthAuditEvent } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

import { AuditCountQuery, AuditCursor, AuditListQuery } from '../shared/audit';
import { CountRes } from '../shared/count';
import { ListCursorRes } from '../shared/listCursor';
import { AuthApiError } from './errors';

export const AuthAuditPageRes = ListCursorRes(AuthAuditEvent, AuditCursor);
export type AuthAuditPageRes = z.infer<typeof AuthAuditPageRes>;

export const internalAuditContr = buildContract((c) =>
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
          .prepare((p) => p.query(AuditListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthAuditPageRes)),
      countAuthAudit: (e) =>
        e
          .method('GET')
          .path('/authentication/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountRes)),
    }),
);
