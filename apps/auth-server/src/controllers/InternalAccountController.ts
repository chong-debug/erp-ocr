import { randomUUID } from 'node:crypto';

import {
  DEFAULT_AUTH_ACCOUNT_SORT,
  ACCOUNT_AUDIT_CONTEXT_HEADER,
  AccountAuditContextHeader,
  internalAccountContract,
  ORPHAN_ACCOUNT_CLEANUP_HEADER,
  OrphanAccountCleanupHeader,
} from '@erp-ocr/contract/auth';
import type { AuthAccountQuery } from '@erp-ocr/contract/auth';
import {
  AuthAccountRepository,
  AuthAuditEventRepository,
  AuthIdentityRepository,
  AuthSessionRepository,
  LocalCredentialRepository,
  RefreshTokenRepository,
} from '@erp-ocr/db/auth';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import { AuditOutcome, type AuditOperationContext, type AuthAccount } from '@erp-ocr/schema';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { ObjectId } from 'bson';
import type { Filter, MongoClient } from 'mongodb';

import { provisionLocalAccount } from '../auth/provisionLocalAccount';
import { AppConfig } from '../config';
import { requireServiceKey } from '../middlewares/requireServiceKey';
import { AuthAuditService } from '../providers/AuthAuditService';

export class InternalAccountController extends Controller {
  @Inject() declare private config: AppConfig;
  @Inject() declare private authAuditService: AuthAuditService;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;
  @Inject() declare private authAuditEventRepository: AuthAuditEventRepository;
  @Inject() declare private authAccountRepository: AuthAccountRepository;
  @Inject() declare private authIdentityRepository: AuthIdentityRepository;
  @Inject() declare private localCredentialRepository: LocalCredentialRepository;
  @Inject() declare private authSessionRepository: AuthSessionRepository;
  @Inject() declare private refreshTokenRepository: RefreshTokenRepository;

  constructor() {
    super();
    const serviceKeyMiddleware = requireServiceKey(() => this.config.serviceKey);
    this.implement(internalAccountContract, (r) =>
      r.handlers({
        listAccounts: {
          middlewares: [serviceKeyMiddleware],
          handler: (query) => this.listAccounts(query),
        },
        createLocalAccount: {
          middlewares: [serviceKeyMiddleware],
          handler: async (input, ctx) => {
            return provisionLocalAccount(
              this.client,
              this.authAccountRepository,
              this.authIdentityRepository,
              this.localCredentialRepository,
              this.authAuditEventRepository,
              {
                ...input,
                auditContext: input.auditContext
                  ? {
                      ...input.auditContext,
                      correlationId: input.auditContext.correlationId ?? ctx.state.correlationId,
                    }
                  : {
                      operationId: randomUUID(),
                      actor: { kind: 'system', name: 'internal-account-api' },
                      correlationId: ctx.state.correlationId,
                    },
                passwordMinLength: this.config.passwordMinLength,
              },
            );
          },
        },
        lookupAccounts: {
          middlewares: [serviceKeyMiddleware],
          handler: ({ accountIds }) => this.lookupAccounts(accountIds),
        },
        getAccount: {
          middlewares: [serviceKeyMiddleware],
          handler: async (_id) => {
            return this.accountResponse(_id);
          },
        },
        updateAccountStatus: {
          middlewares: [serviceKeyMiddleware],
          handler: async (_id, input, ctx) => {
            const context: AuditOperationContext = input.auditContext
              ? { ...input.auditContext, correlationId: input.auditContext.correlationId ?? ctx.state.correlationId }
              : {
                  operationId: randomUUID(),
                  actor: { kind: 'system', name: 'internal-account-api' },
                  correlationId: ctx.state.correlationId,
                };
            const id = _id;
            const revoked = await this.client.withSession((session) =>
              session.withTransaction(async () => {
                const account = await this.authAccountRepository.findOne({ _id: id }, { session });
                if (!account) throw notFound('account', id.toHexString());
                if (account.status !== input.status) {
                  await this.authAccountRepository.persist({ ...account, status: input.status }, { session });
                  const occurredAt = new Date();
                  await this.authAuditEventRepository.create(
                    {
                      schemaVersion: 1,
                      service: 'auth-server',
                      action: 'auth.account_status_changed',
                      outcome: AuditOutcome.enum.succeeded,
                      actor: context.actor,
                      operationId: context.operationId,
                      correlationId: context.correlationId,
                      occurredAt,
                      recordedAt: new Date(),
                      visibility: { kind: 'global' },
                      target: { type: 'account', id: id.toHexString() },
                      data: { before: { status: account.status }, after: { status: input.status } },
                    },
                    { session },
                  );
                }
                return input.status === 'deactivated' ? this.revokeAccountSessions(id, session) : [];
              }),
            );
            await this.recordRevocations(revoked, 'account_deactivated', context);
            return this.accountResponse(id);
          },
        },
        deleteAccount: {
          middlewares: [serviceKeyMiddleware],
          handler: async (_id, ctx) => {
            const rawContext = ctx.get(ORPHAN_ACCOUNT_CLEANUP_HEADER);
            const parsedContext = rawContext ? OrphanAccountCleanupHeader.backward.safeParse(rawContext) : undefined;
            if (parsedContext && !parsedContext.success) throw badRequest('Invalid orphan cleanup context.');
            const cleanup = parsedContext?.success ? parsedContext.data : undefined;
            if (cleanup && cleanup.createdBefore.getTime() > Date.now())
              throw badRequest('Cleanup cutoff cannot be in the future.');
            const rawAuditContext = ctx.get(ACCOUNT_AUDIT_CONTEXT_HEADER);
            if (cleanup && rawAuditContext)
              throw badRequest('Cleanup and administrator audit contexts cannot be combined.');
            const parsedAudit = rawAuditContext
              ? AccountAuditContextHeader.backward.safeParse(rawAuditContext)
              : undefined;
            if (parsedAudit && !parsedAudit.success) throw badRequest('Invalid account audit context.');
            const suppliedContext = parsedAudit?.success ? parsedAudit.data : undefined;
            const context: AuditOperationContext = cleanup
              ? {
                  operationId: cleanup.operationId,
                  actor: { kind: 'system', name: 'orphan-account-cleanup' },
                  correlationId: ctx.state.correlationId,
                }
              : suppliedContext
                ? { ...suppliedContext, correlationId: suppliedContext.correlationId ?? ctx.state.correlationId }
                : {
                    operationId: randomUUID(),
                    actor: { kind: 'system', name: 'internal-account-api' },
                    correlationId: ctx.state.correlationId,
                  };
            const id = _id;
            const revoked = await this.client.withSession((session) =>
              session.withTransaction(async () => {
                const account = await this.authAccountRepository.findOne({ _id: id }, { session });
                if (!account) return [];
                if (
                  cleanup &&
                  (account.createdAt.getTime() !== cleanup.expectedCreatedAt.getTime() ||
                    account.createdAt > cleanup.createdBefore)
                )
                  throw conflict('Account creation time changed or the account is too recent for cleanup.');
                const sessions = await this.authSessionRepository.find(
                  { accountId: id },
                  { projection: { _id: 1 }, session },
                );
                const sessionIds = sessions.map(({ _id }) => _id);
                const newlyRevoked = await this.authSessionRepository.find(
                  { accountId: id, revokedAt: null },
                  { projection: { _id: 1 }, session },
                );
                const now = new Date();
                if (sessionIds.length) {
                  await this.authSessionRepository.collection.updateMany(
                    { _id: { $in: sessionIds }, revokedAt: null },
                    { $set: { revokedAt: now } },
                    { session },
                  );
                  await this.refreshTokenRepository.collection.updateMany(
                    { sessionId: { $in: sessionIds }, spentAt: null },
                    { $set: { spentAt: now, revokedAt: now } },
                    { session },
                  );
                }
                await this.authIdentityRepository.collection.deleteMany({ accountId: id }, { session });
                await this.localCredentialRepository.collection.deleteMany({ accountId: id }, { session });
                await this.authAccountRepository.collection.deleteOne({ _id: id }, { session });
                const occurredAt = new Date();
                await this.authAuditEventRepository.create(
                  {
                    schemaVersion: 1,
                    service: 'auth-server',
                    action: 'auth.account_deleted',
                    outcome: AuditOutcome.enum.succeeded,
                    actor: context.actor,
                    operationId: context.operationId,
                    correlationId: context.correlationId,
                    occurredAt,
                    recordedAt: new Date(),
                    visibility: { kind: 'global' },
                    target: { type: 'account', id: id.toHexString() },
                    data: cleanup
                      ? { reason: 'orphan_cleanup', operator: cleanup.operator }
                      : { reason: 'administrative_delete' },
                  },
                  { session },
                );
                return newlyRevoked.map(({ _id }) => _id);
              }),
            );
            await this.recordRevocations(revoked, 'account_deleted', context);
          },
        },
      }),
    );
  }

  private async listAccounts({ offset, limit, status, sort }: AuthAccountQuery) {
    const filter: Filter<AuthAccount> = status ? { status } : {};
    const [page, total] = await Promise.all([
      limit === 0
        ? Promise.resolve([] as AuthAccount[])
        : this.authAccountRepository.find(filter, {
            sort: { ...Object.fromEntries(sort ?? DEFAULT_AUTH_ACCOUNT_SORT), _id: -1 },
            skip: offset,
            limit,
          }),
      this.authAccountRepository.count(filter),
    ]);
    const items = await this.accountSummaries(page);
    return { items, total };
  }

  private async lookupAccounts(accountIds: ObjectId[]) {
    const accounts = await this.authAccountRepository.collection.find({ _id: { $in: accountIds } }).toArray();
    const accountById = new Map(accounts.map((account) => [account._id.toHexString(), account]));
    return {
      items: await this.accountSummaries(
        accountIds.flatMap((id) => {
          const account = accountById.get(id.toHexString());
          return account ? [account] : [];
        }),
      ),
    };
  }

  private async accountResponse(id: ObjectId) {
    const account = await this.authAccountRepository.findOne({ _id: id });
    if (!account) throw notFound('account', id.toHexString());
    return {
      ...(await this.accountSummaries([account]))[0]!,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    };
  }

  private async accountSummaries(accounts: AuthAccount[]) {
    if (!accounts.length) return [];
    const accountIds = accounts.map(({ _id }) => _id);
    const [identities, credentials] = await Promise.all([
      this.authIdentityRepository.find(
        { accountId: { $in: accountIds } },
        { projection: { accountId: 1, provider: 1 } },
      ),
      this.localCredentialRepository.find(
        { accountId: { $in: accountIds } },
        { projection: { accountId: 1, username: 1 } },
      ),
    ]);
    const providersByAccount = new Map<string, Set<string>>();
    for (const { accountId, provider } of identities) {
      const key = accountId.toHexString();
      const providers = providersByAccount.get(key) ?? new Set<string>();
      providers.add(provider);
      providersByAccount.set(key, providers);
    }
    const usernameByAccount = new Map(
      credentials.map(({ accountId, username }) => [accountId.toHexString(), username]),
    );
    return accounts.map(({ _id, status }) => {
      const accountId = _id.toHexString();
      const username = usernameByAccount.get(accountId);
      return {
        accountId: _id,
        status,
        ...(username ? { username } : {}),
        providers: [...(providersByAccount.get(accountId) ?? [])],
      };
    });
  }

  private async revokeAccountSessions(accountId: ObjectId, session?: import('mongodb').ClientSession) {
    const sessions = await this.authSessionRepository.find(
      { accountId },
      { projection: { _id: 1 }, ...(session ? { session } : {}) },
    );
    const sessionIds = sessions.map(({ _id }) => _id);
    if (!sessionIds.length) return [];
    const newlyRevoked = await this.authSessionRepository.find(
      { accountId, revokedAt: null },
      { projection: { _id: 1 }, ...(session ? { session } : {}) },
    );
    const now = new Date();
    await this.authSessionRepository.collection.updateMany(
      { _id: { $in: sessionIds }, revokedAt: null },
      { $set: { revokedAt: now } },
      ...(session ? [{ session }] : []),
    );
    await this.refreshTokenRepository.collection.updateMany(
      { sessionId: { $in: sessionIds }, spentAt: null },
      { $set: { spentAt: now, revokedAt: now } },
      ...(session ? [{ session }] : []),
    );
    return newlyRevoked.map(({ _id }) => _id);
  }

  private async recordRevocations(
    ids: ObjectId[],
    reason: 'account_deactivated' | 'account_deleted',
    context: AuditOperationContext,
  ) {
    for (const id of ids)
      await this.authAuditService.record(
        {
          action: 'auth.session_revoked',
          outcome: AuditOutcome.enum.succeeded,
          actor: context.actor,
          target: { type: 'session', id: id.toHexString() },
          data: { reason },
        },
        context.correlationId,
        context.operationId,
      );
  }
}
