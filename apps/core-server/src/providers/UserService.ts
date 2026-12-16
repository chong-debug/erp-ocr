import { isDeepStrictEqual } from 'node:util';

import type { AuthAccountListResponse } from '@erp-ocr/contract/auth';
import {
  internalAccountContract,
  ACCOUNT_AUDIT_CONTEXT_HEADER,
  AccountAuditContextHeader,
} from '@erp-ocr/contract/auth';
import type { AuthAccountResponse } from '@erp-ocr/contract/auth';
import { DEFAULT_USER_SORT } from '@erp-ocr/contract/core';
import type {
  LocalUserInit,
  UserQuery,
  UserPageResponse,
  UserProfilePatch,
  UserRoleAssignmentsPatch,
  UserResponse,
  UserListResponse,
} from '@erp-ocr/contract/core';
import { AuditEventRepository, UserRepository } from '@erp-ocr/db/core';
import { badGateway, notFound } from '@erp-ocr/http';
import type { AuditOperationContext, RoleAssignment, User, UserStatusChangedAuditEvent } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { TRestClient } from '@jig-software/trest-client';
import { ObjectId, type ClientSession, type Filter, type MongoClient } from 'mongodb';

import { principalAuditContext, userAuditEnvelope } from '../audit/context';
import type { Principal } from '../auth/rbac';
import { AppConfig } from '../config';
import { lastActiveGlobalAdministrator, selfUserRemoval } from '../errors';
import { ProvisioningService } from './ProvisioningService';

const GLOBAL_ADMIN = { role: 'admin', scope: { kind: 'global' } };
const GUARD_ID = 'active-global-admins';

const assignmentKeys = (assignments: RoleAssignment[]) =>
  [
    ...new Set(
      assignments.map(({ role, scope }) =>
        JSON.stringify(
          scope.kind === 'global' ? [role, 'global'] : [role, 'resource', scope.resourceType, scope.resourceId],
        ),
      ),
    ),
  ].sort();

export class UserService {
  @Inject() declare private provisioningService: ProvisioningService;
  @Inject() declare private config: AppConfig;
  @Inject() declare private userRepository: UserRepository;
  @Inject() declare private auditEventRepository: AuditEventRepository;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;
  private accountClient?: TRestClient<typeof internalAccountContract>;

  async create(input: LocalUserInit, principal: Principal, correlationId?: string) {
    const result = await this.provisioningService.create(
      input,
      {
        kind: 'principal',
        issuer: principal.authIssuer,
        subject: principal.authSubject,
        userId: principal._id,
      },
      correlationId,
    );
    return {
      user: this.response(result.user, await this.getAccount(result.user.authSubject)),
      operationId: result.operationId,
    };
  }

  async listUsers({ offset, limit, status, sort }: UserQuery): Promise<UserPageResponse> {
    const filter: Filter<User> = status ? { status } : {};
    const [page, total] = await Promise.all([
      limit === 0
        ? Promise.resolve([] as User[])
        : this.userRepository.find(filter, {
            sort: { ...Object.fromEntries(sort ?? DEFAULT_USER_SORT), _id: -1 },
            skip: offset,
            limit,
          }),
      this.userRepository.count(filter),
    ]);
    const accountIds = [
      ...new Set(page.flatMap((user) => (this.authAccountId(user) ? [this.authAccountId(user)!] : []))),
    ].map((id) => new ObjectId(id));
    const accounts = await this.lookupAccounts(accountIds);
    return {
      items: page.map((user) => this.listResponse(user, this.authAccountId(user), accounts)),
      total,
    };
  }

  async get(userId: ObjectId) {
    const user = await this.findUser(userId);
    const accountId = this.authAccountId(user);
    const account = accountId ? await this.getAccount(accountId) : null;
    return this.response(user, account);
  }

  updateProfile(userId: ObjectId, patch: UserProfilePatch, principal: Principal, correlationId?: string) {
    return this.updateFields(userId, patch, principal, correlationId);
  }

  replaceRoleAssignments(
    userId: ObjectId,
    patch: UserRoleAssignmentsPatch,
    principal: Principal,
    correlationId?: string,
  ) {
    return this.updateFields(userId, patch, principal, correlationId);
  }

  private async updateFields(
    userId: ObjectId,
    patch: Partial<Pick<User, 'name' | 'roleAssignments'>>,
    principal: Principal,
    correlationId?: string,
  ) {
    const context = principalAuditContext(principal, correlationId);
    const user = await this.mutateUser(async (session) => {
      const current = await this.findUser(userId, session);
      const updated: User = {
        ...current,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.roleAssignments !== undefined ? { roleAssignments: patch.roleAssignments } : {}),
      };
      const rolesChanged = !isDeepStrictEqual(
        assignmentKeys(current.roleAssignments),
        assignmentKeys(updated.roleAssignments),
      );
      const nameChanged = current.name !== updated.name;
      if (!rolesChanged && !nameChanged) return current;
      await this.preserveGlobalAdmin(current, updated, session);
      await this.userRepository.persist(updated, { session });
      if (rolesChanged)
        await this.auditEventRepository.create(
          {
            ...userAuditEnvelope(userId, context),
            action: 'user.roles_changed',
            data: {
              before: { roleAssignments: current.roleAssignments },
              after: { roleAssignments: updated.roleAssignments },
            },
          },
          { session },
        );
      if (nameChanged)
        await this.auditEventRepository.create(
          {
            ...userAuditEnvelope(userId, context),
            action: 'user.name_changed',
            data: { before: { name: current.name }, after: { name: updated.name } },
          },
          { session },
        );
      return updated;
    });
    const accountId = this.authAccountId(user);
    return {
      user: this.response(user, accountId ? await this.getAccount(accountId) : null),
      operationId: context.operationId,
    };
  }

  async deactivate(userId: ObjectId, principal: Principal, correlationId?: string) {
    this.rejectSelfTarget(userId, principal);
    const context = principalAuditContext(principal, correlationId);
    const user = await this.mutateUser(async (session) => {
      const current = await this.findUser(userId, session);
      await this.preserveGlobalAdmin(current, { ...current, status: 'deactivated' }, session);
      return this.persistStatus(current, 'deactivated', 'administrative_change', context, session);
    });
    const accountId = this.authAccountId(user);
    if (accountId) await this.setAccountStatus(accountId, 'deactivated', context);
    return context.operationId;
  }

  async activate(userId: ObjectId, principal: Principal, correlationId?: string) {
    const context = principalAuditContext(principal, correlationId);
    const current = await this.findUser(userId);
    const accountId = this.authAccountId(current);
    if (accountId) await this.setAccountStatus(accountId, 'active', context);
    await this.mutateUser(async (session) => {
      const user = await this.findUser(userId, session);
      await this.persistStatus(user, 'active', 'administrative_change', context, session);
    });
    return context.operationId;
  }

  async delete(userId: ObjectId, principal: Principal, correlationId?: string) {
    this.rejectSelfTarget(userId, principal);
    const context = principalAuditContext(principal, correlationId);
    const user = await this.mutateUser(async (session) => {
      const current = await this.userRepository.findOne({ _id: userId }, { session });
      if (!current) return null;
      await this.preserveGlobalAdmin(current, { ...current, status: 'deactivated' }, session);
      return this.persistStatus(current, 'deactivated', 'deletion', context, session);
    });
    if (!user) return context.operationId;
    const accountId = this.authAccountId(user);
    if (accountId) await this.deleteAccount(accountId, context);
    await this.mutateUser(async (session) => {
      const current = await this.userRepository.findOne({ _id: user._id }, { session });
      if (!current) return;
      // A concurrent activation/role change must not bypass the last-admin guard at final removal.
      await this.preserveGlobalAdmin(current, { ...current, status: 'deactivated' }, session);
      await this.userRepository.deleteOne({ _id: current._id }, { session });
      await this.auditEventRepository.create(
        {
          ...userAuditEnvelope(current._id, context),
          action: 'user.deleted',
          data: { before: { name: current.name, status: current.status, roleAssignments: current.roleAssignments } },
        },
        { session },
      );
    });
    return context.operationId;
  }

  private async persistStatus(
    current: User,
    status: User['status'],
    reason: UserStatusChangedAuditEvent['data']['reason'],
    context: AuditOperationContext,
    session: ClientSession,
  ) {
    if (current.status === status && (status === 'active' || current.authTokensValidAfter)) return current;
    const updated: User = {
      ...current,
      status,
      ...(status === 'deactivated' ? { authTokensValidAfter: new Date() } : {}),
    };
    await this.userRepository.persist(updated, { session });
    if (current.status !== status)
      await this.auditEventRepository.create(
        {
          ...userAuditEnvelope(current._id, context),
          action: 'user.status_changed',
          data: { before: { status: current.status }, after: { status }, reason },
        },
        { session },
      );
    return updated;
  }

  private getAccountClient(context?: AuditOperationContext) {
    const serviceKey = this.config.serviceKey;
    if (!serviceKey) throw badGateway('User account operations are not configured.');
    if (!context && this.accountClient) return this.accountClient;
    const client = new TRestClient(internalAccountContract, this.config.authServiceURL).use(async (ctx, next) => {
      ctx.request.headers = {
        ...ctx.request.headers,
        'x-service-key': serviceKey,
        ...(context ? { [ACCOUNT_AUDIT_CONTEXT_HEADER]: AccountAuditContextHeader.forward.parse(context) } : {}),
      };
      await next();
    });
    if (!context) this.accountClient = client;
    return client;
  }

  private async mutateUser<T>(action: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) =>
      session.withTransaction(async () => {
        await this.client
          .db(this.config.databaseName)
          .collection<{ _id: string; revision: number }>('_userAdminGuards')
          .updateOne({ _id: GUARD_ID }, { $inc: { revision: 1 } }, { upsert: true, session });
        return action(session);
      }),
    );
  }

  private async preserveGlobalAdmin(current: User, next: User, session: ClientSession) {
    if (!this.isActiveGlobalAdmin(current) || this.isActiveGlobalAdmin(next)) return;
    const count = await this.userRepository.collection.countDocuments(
      { status: 'active', roleAssignments: { $elemMatch: { role: 'admin', 'scope.kind': 'global' } } },
      { session },
    );
    if (count <= 1) throw lastActiveGlobalAdministrator();
  }

  private isGlobalAdmin(user: User) {
    return user.roleAssignments.some(({ role, scope }) => role === GLOBAL_ADMIN.role && scope.kind === 'global');
  }

  private isActiveGlobalAdmin(user: User) {
    return user.status === 'active' && this.isGlobalAdmin(user);
  }

  private authAccountId(user: User): string | null {
    if (user.authAccountId) return user.authAccountId.toHexString();
    if (user.authAccountId === null) return null;
    // Profiles created before explicit account links used the ObjectId account ID as the auth subject.
    return /^[a-f\d]{24}$/i.test(user.authSubject) ? user.authSubject.toLowerCase() : null;
  }

  private rejectSelfTarget(userId: ObjectId, principal: Principal) {
    if (userId.equals(principal._id)) throw selfUserRemoval();
  }

  private async findUser(userId: ObjectId, session?: ClientSession) {
    const user = await this.userRepository.findOne({ _id: userId }, session ? { session } : {});
    if (!user) throw notFound('user', userId.toHexString());
    return user;
  }

  private response(user: User, account: AuthAccountResponse | null): UserResponse {
    return {
      _id: user._id,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      name: user.name,
      status: user.status,
      roleAssignments: user.roleAssignments,
      authAccount: account,
    };
  }

  private listResponse(
    user: User,
    accountId: string | null,
    accounts: Map<string, AuthAccountListResponse>,
  ): UserListResponse {
    return {
      _id: user._id,
      createdAt: user.createdAt,
      name: user.name,
      status: user.status,
      roleAssignments: user.roleAssignments,
      authAccount: accountId ? accounts.get(accountId)! : null,
    };
  }

  private async lookupAccounts(accountIds: ObjectId[]) {
    if (!accountIds.length) return new Map<string, AuthAccountListResponse>();
    const dispatcher = this.getAccountClient().actions.lookupAccounts.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, result] = await dispatcher.dispatch({ accountIds }).finally(() => clearTimeout(timeout));
    if (error) throw badGateway('Linked authentication accounts could not be listed; retry safely.');
    const accounts = new Map(result.items.map((account) => [account.accountId.toHexString(), account]));
    if (accountIds.some((accountId) => !accounts.has(accountId.toHexString())))
      throw badGateway('A linked authentication account was not found while listing users.');
    return accounts;
  }

  private async getAccount(accountId: string): Promise<AuthAccountResponse | null> {
    const dispatcher = this.getAccountClient().actions.getAccount.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, result] = await dispatcher.dispatch(new ObjectId(accountId)).finally(() => clearTimeout(timeout));
    if (error) throw badGateway('The linked authentication account operation could not be confirmed; retry safely.');
    return result;
  }

  private async setAccountStatus(
    accountId: string,
    status: 'active' | 'deactivated',
    auditContext: AuditOperationContext,
  ): Promise<AuthAccountResponse> {
    const dispatcher = this.getAccountClient().actions.updateAccountStatus.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, result] = await dispatcher
      .dispatch(new ObjectId(accountId), { status, auditContext })
      .finally(() => clearTimeout(timeout));
    if (error) throw badGateway('The linked authentication account operation could not be confirmed; retry safely.');
    return result;
  }

  private async deleteAccount(accountId: string, context: AuditOperationContext): Promise<void> {
    const dispatcher = this.getAccountClient(context).actions.deleteAccount.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error] = await dispatcher.dispatch(new ObjectId(accountId)).finally(() => clearTimeout(timeout));
    if (error) throw badGateway('The linked authentication account operation could not be confirmed; retry safely.');
  }
}
