import { AuditOperationContext, OrphanAccountCleanupDetails } from '@erp-ocr/schema';
import { A, buildContract, serializable } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { EJSON } from 'bson';
import { z } from 'zod';

import { ListPageResponse } from '../shared/listPage';
import { ListQuery } from '../shared/listQuery';
import { SortSpec } from '../shared/sortSpec';
import { AuthApiError } from './errors';

export const AuthAccountResponse = z.object({
  accountId: objectId(),
  status: z.enum(['active', 'deactivated']),
  username: z.string().optional(),
  providers: z.array(z.string()),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type AuthAccountResponse = z.infer<typeof AuthAccountResponse>;

export const AuthAccountListResponse = AuthAccountResponse.omit({ createdAt: true, updatedAt: true });
export type AuthAccountListResponse = z.infer<typeof AuthAccountListResponse>;

export const ACCOUNT_AUDIT_CONTEXT_HEADER = 'x-account-audit-context';
/** Trusted context for internal account deletion; public core requests never supply their actor. */
export const AccountAuditContextHeader = serializable(AuditOperationContext, {
  forward: (value) => encodeURIComponent(EJSON.stringify(value, { relaxed: false })),
  backward: (value) => AuditOperationContext.parse(EJSON.parse(decodeURIComponent(value), { relaxed: true })),
});

export const ORPHAN_ACCOUNT_CLEANUP_HEADER = 'x-orphan-account-cleanup';
export const OrphanAccountCleanupContext = z.strictObject({
  operationId: z.uuid(),
  operator: OrphanAccountCleanupDetails.shape.operator,
  expectedCreatedAt: z.date(),
  createdBefore: z.date(),
});
export type OrphanAccountCleanupContext = z.infer<typeof OrphanAccountCleanupContext>;

/** Optional trusted maintenance context for the existing service-key-protected DELETE endpoint. */
export const OrphanAccountCleanupHeader = serializable(OrphanAccountCleanupContext, {
  forward: (value) => encodeURIComponent(EJSON.stringify(value, { relaxed: false })),
  backward: (value) => OrphanAccountCleanupContext.parse(EJSON.parse(decodeURIComponent(value), { relaxed: true })),
});

export const AuthAccountStatusPatch = z.strictObject({
  status: z.enum(['active', 'deactivated']),
  auditContext: AuditOperationContext.optional(),
});

export const LocalAccountInit = z.strictObject({
  /** Caller-generated UUID for one creation operation. Reuse it with the same credentials on retries so core can
   * finish creating the application profile if the auth account was created before an interruption. */
  requestId: z.uuid(),
  username: z.string().regex(/^[A-Za-z0-9._-]{3,100}$/),
  password: z.string().min(1).max(64),
});
export type LocalAccountInit = z.infer<typeof LocalAccountInit>;

/** Audit context is trusted service input, never part of the public account/profile creation payload. */
export const InternalLocalAccountInit = LocalAccountInit.extend({ auditContext: AuditOperationContext.optional() });
export type InternalLocalAccountInit = z.infer<typeof InternalLocalAccountInit>;

export const LocalAccountCreated = z.object({ accountId: objectId(), operationId: z.uuid() });

export const AuthAccountSortSpec = SortSpec(['createdAt', 'status'] as const);
export const DEFAULT_AUTH_ACCOUNT_SORT = [['createdAt', -1]] as const;

export const AuthAccountQuery = ListQuery({
  status: z.enum(['active', 'deactivated']).optional(),
  sort: AuthAccountSortSpec.optional(),
});
export type AuthAccountQuery = z.infer<typeof AuthAccountQuery>;

export const AuthAccountPageResponse = ListPageResponse(AuthAccountListResponse);
export type AuthAccountPageResponse = z.infer<typeof AuthAccountPageResponse>;

export const AuthAccountLookup = z.strictObject({
  accountIds: z.array(objectId()).min(1).max(100),
});
export type AuthAccountLookup = z.infer<typeof AuthAccountLookup>;

export const AuthAccountLookupResponse = z.object({ items: z.array(AuthAccountListResponse) });
export type AuthAccountLookupResponse = z.infer<typeof AuthAccountLookupResponse>;

/** Trusted service operations; the auth server checks the service key before executing them. */
export const internalAccountContract = buildContract((c) =>
  c
    .prefix('internal/accounts')
    .parse((p) =>
      p.error
        .object(400, AuthApiError)
        .error.object(401, AuthApiError)
        .error.object(404, AuthApiError)
        .error.object(409, AuthApiError)
        .error.object(500, AuthApiError),
    )
    .endpoints({
      listAccounts: (e) =>
        e
          .method('GET')
          .path('/')
          .prepare((p) => p.query(AuthAccountQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthAccountPageResponse)),
      createLocalAccount: (e) =>
        e
          .method('POST')
          .path('/local')
          .prepare((p) => p.body.json(InternalLocalAccountInit).annotate<[input: A]>())
          .parse((p) => p.success.object(200, LocalAccountCreated)),
      lookupAccounts: (e) =>
        e
          .method('POST')
          .path('/lookup')
          .prepare((p) => p.body.json(AuthAccountLookup).annotate<[query: A]>())
          .parse((p) => p.success.object(200, AuthAccountLookupResponse)),
      getAccount: (e) =>
        e
          .method('GET')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[_id: A]>())
          .parse((p) => p.success.object(200, AuthAccountResponse)),
      updateAccountStatus: (e) =>
        e
          .method('PATCH')
          .path('/:_id/status')
          .prepare((p) => p.param('_id', objectId()).body.json(AuthAccountStatusPatch).annotate<[_id: A, input: A]>())
          .parse((p) => p.success.object(200, AuthAccountResponse)),
      deleteAccount: (e) =>
        e
          .method('DELETE')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[_id: A]>())
          .parse((p) => p.success.void(204)),
    }),
);
