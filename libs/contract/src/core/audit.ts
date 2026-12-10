import { AuditEvent, AuthorizationDeniedAuditEvent } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

import { AuthAuditPageRes } from '../auth/audit';
import { AuditCursor, AuditCountQuery, AuditListQuery } from '../shared/audit';
import { CountRes } from '../shared/count';
import { ListCursorRes } from '../shared/listCursor';
import { CoreApiError } from './errors';

export { AuditCursor, AuditCountQuery, AuditListQuery } from '../shared/audit';

export const AuditRes = AuditEvent;
export type AuditRes = z.infer<typeof AuditRes>;

export const AuditPageRes = ListCursorRes(AuditRes, AuditCursor);
export type AuditPageRes = z.infer<typeof AuditPageRes>;

export const AuthorizationAuditPageRes = ListCursorRes(AuthorizationDeniedAuditEvent, AuditCursor);
export type AuthorizationAuditPageRes = z.infer<typeof AuthorizationAuditPageRes>;

export const auditContr = buildContract((c) =>
  c
    .prefix('audit')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(502, CoreApiError)
        .error.object(500, CoreApiError),
    )
    .endpoints({
      listAuthorizationAudit: (e) =>
        e
          .method('GET')
          .path('/authorization')
          .prepare((p) => p.query(AuditListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthorizationAuditPageRes)),
      countAuthorizationAudit: (e) =>
        e
          .method('GET')
          .path('/authorization/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountRes)),
      listAuthenticationAudit: (e) =>
        e
          .method('GET')
          .path('/authentication')
          .prepare((p) => p.query(AuditListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthAuditPageRes)),
      countAuthenticationAudit: (e) =>
        e
          .method('GET')
          .path('/authentication/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountRes)),
      countBusinessAudit: (e) =>
        e
          .method('GET')
          .path('/business/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountRes)),
      listBusinessAudit: (e) =>
        e
          .method('GET')
          .path('/business')
          .prepare((p) => p.query(AuditListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuditPageRes)),
    }),
);
