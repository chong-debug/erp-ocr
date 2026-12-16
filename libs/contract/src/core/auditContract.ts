import { AuditEvent, AuthorizationDeniedAuditEvent } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

import { AuthAuditPageResponse } from '../auth/internalAuditContract';
import { AuditCursor, AuditCountQuery, AuditQuery } from '../shared/audit';
import { CountResponse } from '../shared/count';
import { ListCursorResponse } from '../shared/listCursor';
import { CoreApiError } from './errors';

export { AuditCursor, AuditCountQuery, AuditQuery } from '../shared/audit';

export const AuditResponse = AuditEvent;
export type AuditResponse = z.infer<typeof AuditResponse>;

export const AuditPageResponse = ListCursorResponse(AuditResponse, AuditCursor);
export type AuditPageResponse = z.infer<typeof AuditPageResponse>;

export const AuthorizationAuditPageResponse = ListCursorResponse(AuthorizationDeniedAuditEvent, AuditCursor);
export type AuthorizationAuditPageResponse = z.infer<typeof AuthorizationAuditPageResponse>;

export const auditContract = buildContract((c) =>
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
          .prepare((p) => p.query(AuditQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthorizationAuditPageResponse)),
      countAuthorizationAudit: (e) =>
        e
          .method('GET')
          .path('/authorization/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountResponse)),
      listAuthenticationAudit: (e) =>
        e
          .method('GET')
          .path('/authentication')
          .prepare((p) => p.query(AuditQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthAuditPageResponse)),
      countAuthenticationAudit: (e) =>
        e
          .method('GET')
          .path('/authentication/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountResponse)),
      countBusinessAudit: (e) =>
        e
          .method('GET')
          .path('/business/-/count')
          .prepare((p) => p.query(AuditCountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, CountResponse)),
      listBusinessAudit: (e) =>
        e
          .method('GET')
          .path('/business')
          .prepare((p) => p.query(AuditQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuditPageResponse)),
    }),
);
