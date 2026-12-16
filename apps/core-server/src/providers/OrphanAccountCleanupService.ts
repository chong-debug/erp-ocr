import { randomUUID } from 'node:crypto';

import {
  internalAccountContract,
  ORPHAN_ACCOUNT_CLEANUP_HEADER,
  OrphanAccountCleanupContext,
  OrphanAccountCleanupHeader,
  type AuthAccountResponse,
} from '@erp-ocr/contract/auth';
import { UserRepository } from '@erp-ocr/db/core';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { TRestClient } from '@jig-software/trest-client';
import { ObjectId } from 'bson';

import { AppConfig } from '../config';

export interface AccountCleanupRow {
  accountId: string;
  username?: string;
  createdAt?: Date;
  status: 'candidate' | 'linked' | 'recent' | 'missing' | 'deleted' | 'unconfirmed';
  operationId?: string;
}

export function cleanupCutoff(minAgeHours: number, now = new Date()): Date {
  const cutoff = new Date(now.getTime() - minAgeHours * 3600000);
  if (!Number.isFinite(minAgeHours) || minAgeHours <= 0 || !Number.isFinite(cutoff.getTime()))
    throw new Error('Minimum account age must be a positive, finite number of hours within the date range.');
  return cutoff;
}

/** Maintenance-only reconciliation: provisioning must be stopped and drained before deleting selected accounts. */
export class OrphanAccountCleanupService {
  @Inject() declare private config: AppConfig;
  @Inject() declare private userRepository: UserRepository;
  @Inject() declare private logger: Logger;

  async preview(minAgeHours = 24): Promise<AccountCleanupRow[]> {
    const cutoff = cleanupCutoff(minAgeHours);
    const client = this.client();
    const rows = new Map<string, AccountCleanupRow>();
    let offset = 0;
    for (;;) {
      const dispatcher = client.actions.listAccounts.createDispatcher();
      const timeout = setTimeout(() => dispatcher.abort(), 10000);
      const [error, page] = await dispatcher.dispatch({ offset, limit: 100 }).finally(() => clearTimeout(timeout));
      if (error) throw new Error('Authentication accounts could not be listed.');
      for (const item of page.items) {
        const account = await this.account(client, item.accountId);
        rows.set(
          item.accountId.toHexString(),
          account
            ? await this.inspect(account, cutoff)
            : { accountId: item.accountId.toHexString(), status: 'missing' },
        );
      }
      offset += page.items.length;
      if (!page.items.length || offset >= page.total) break;
    }
    return [...rows.values()];
  }

  async deleteSelected(
    ids: readonly ObjectId[],
    options: { operator: string; provisioningStopped: boolean; minAgeHours?: number },
  ): Promise<AccountCleanupRow[]> {
    if (!options.provisioningStopped)
      throw new Error('Stop and drain all provisioning callers, then acknowledge --provisioning-stopped.');
    const operator = OrphanAccountCleanupContext.shape.operator.safeParse(options.operator);
    if (!operator.success) throw new Error('Provide --operator with 1–200 nonblank characters.');
    if (!ids.length) throw new Error('Select explicit account IDs for deletion.');
    const cutoff = cleanupCutoff(options.minAgeHours ?? 24);
    const client = this.client();
    const rows: AccountCleanupRow[] = [];
    for (const id of new Map(ids.map((value) => [value.toHexString(), value])).values()) {
      let row: AccountCleanupRow = { accountId: id.toHexString(), status: 'unconfirmed' };
      try {
        const account = await this.account(client, id);
        if (!account) {
          rows.push({ accountId: id.toHexString(), status: 'missing' });
          continue;
        }
        row = await this.inspect(account, cutoff);
        if (row.status !== 'candidate') {
          rows.push(row);
          continue;
        }
        // Recheck core links immediately before the auth call; maintenance quiescence closes the cross-service race.
        if (await this.linked(id)) {
          rows.push({ ...row, status: 'linked' });
          continue;
        }
        const operationId = randomUUID();
        row = { ...row, operationId, status: 'unconfirmed' };
        const context = {
          operationId,
          operator: operator.data,
          expectedCreatedAt: account.createdAt,
          createdBefore: cutoff,
        };
        const dispatcher = this.client(context).actions.deleteAccount.createDispatcher();
        const timeout = setTimeout(() => dispatcher.abort(), 10000);
        const [error] = await dispatcher.dispatch(id).finally(() => clearTimeout(timeout));
        // Do not retry or infer failure: the deletion may have committed before the response was lost.
        if (!error) row.status = 'deleted';
      } catch (error) {
        this.logger.error(error, { accountId: id.toHexString() });
        row.status = 'unconfirmed';
      }
      rows.push(row);
    }
    return rows;
  }

  private async inspect(account: AuthAccountResponse, cutoff: Date): Promise<AccountCleanupRow> {
    const status = (await this.linked(account.accountId))
      ? 'linked'
      : account.createdAt > cutoff
        ? 'recent'
        : 'candidate';
    return {
      accountId: account.accountId.toHexString(),
      username: account.username,
      createdAt: account.createdAt,
      status,
    };
  }

  private async linked(id: ObjectId): Promise<boolean> {
    return !!(await this.userRepository.findOne(
      {
        $or: [
          { authAccountId: id },
          { authIssuer: this.config.authIssuer, authSubject: new RegExp(`^${id.toHexString()}$`, 'i') },
        ],
      },
      { projection: { _id: 1 } },
    ));
  }

  private async account(
    client: TRestClient<typeof internalAccountContract>,
    id: ObjectId,
  ): Promise<AuthAccountResponse | null> {
    const dispatcher = client.actions.getAccount.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, account] = await dispatcher.dispatch(id).finally(() => clearTimeout(timeout));
    if (error) {
      if (error.kind === 'response' && error.status === 404) return null;
      throw new Error('Authentication account metadata could not be confirmed.');
    }
    return account;
  }

  private client(cleanup?: OrphanAccountCleanupContext) {
    const serviceKey = this.config.serviceKey;
    if (!serviceKey) throw new Error('Account cleanup requires matching serviceKey configuration.');
    const contextHeader = cleanup ? OrphanAccountCleanupHeader.forward.parse(cleanup) : undefined;
    return new TRestClient(internalAccountContract, this.config.authServiceURL).use(async (ctx, next) => {
      ctx.request.headers = {
        ...ctx.request.headers,
        'x-service-key': serviceKey,
        ...(contextHeader ? { [ORPHAN_ACCOUNT_CLEANUP_HEADER]: contextHeader } : {}),
      };
      await next();
    });
  }
}
