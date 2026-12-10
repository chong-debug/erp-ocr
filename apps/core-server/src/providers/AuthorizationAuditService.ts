import { randomUUID } from 'node:crypto';

import type { AuditListQuery, AuditCountQuery, AuthorizationAuditPageRes } from '@erp-ocr/contract/core';
import { AuthorizationAuditEventRepository } from '@erp-ocr/db/core';
import { AuditOutcome, type AuthorizationDeniedAuditEvent } from '@erp-ocr/schema';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import type { Context } from 'koa';
import type { Filter } from 'mongodb';

import { auditFilter } from '../audit/query';
import type { Principal } from '../auth/rbac';

export class AuthorizationAuditService {
  @Inject() declare private authorizationAuditEventRepo: AuthorizationAuditEventRepository;
  @Inject() declare private logger: Logger;

  async record(ctx: Context) {
    const denial = ctx.state.authorizationDenial;
    if (!denial) return;
    try {
      await this.authorizationAuditEventRepo.create({
        ...denial,
        schemaVersion: 1,
        service: 'core-server',
        action: 'authorization.denied',
        outcome: AuditOutcome.enum.denied,
        operationId: randomUUID(),
        occurredAt: new Date(),
        recordedAt: new Date(),
        correlationId: ctx.state.correlationId,
      });
    } catch (error) {
      this.logger.error(error, { action: 'authorization.denied', correlationId: ctx.state.correlationId });
    }
  }

  async list(query: AuditListQuery, principal: Principal): Promise<AuthorizationAuditPageRes> {
    let filter = auditFilter(query, principal) as Filter<AuthorizationDeniedAuditEvent>;
    if (query.cursor) {
      const { recordedAt, _id } = query.cursor;
      filter = { $and: [filter, { $or: [{ recordedAt: { $lt: recordedAt } }, { recordedAt, _id: { $lt: _id } }] }] };
    }
    const rows = await this.authorizationAuditEventRepo.find(filter, {
      sort: { recordedAt: -1, _id: -1 },
      limit: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > query.limit && last ? { recordedAt: last.recordedAt, _id: last._id } : null,
    };
  }

  count(query: AuditCountQuery, principal: Principal) {
    return this.authorizationAuditEventRepo.count(
      auditFilter(query, principal) as Filter<AuthorizationDeniedAuditEvent>,
    );
  }
}
