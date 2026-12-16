import type { AuditCountQuery, AuditQuery, AuditPageResponse } from '@erp-ocr/contract/core';
import type { CountResponse } from '@erp-ocr/contract/shared';
import { AuditEventRepository } from '@erp-ocr/db/core';
import type { AuditEvent } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import type { Filter } from 'mongodb';

import { auditFilter } from '../audit/query';
import type { Principal } from '../auth/rbac';

export class AuditService {
  @Inject() declare private auditEventRepository: AuditEventRepository;

  async list(query: AuditQuery, principal: Principal): Promise<AuditPageResponse> {
    const { cursor, limit } = query;
    let filter = auditFilter(query, principal) as Filter<AuditEvent>;
    if (cursor) {
      const { recordedAt, _id } = cursor;
      filter = { $and: [filter, { $or: [{ recordedAt: { $lt: recordedAt } }, { recordedAt, _id: { $lt: _id } }] }] };
    }
    const rows = await this.auditEventRepository.find(filter, { sort: { recordedAt: -1, _id: -1 }, limit: limit + 1 });
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? { recordedAt: last.recordedAt, _id: last._id } : null };
  }

  async count(query: AuditCountQuery, principal: Principal): Promise<CountResponse> {
    return this.auditEventRepository.count(auditFilter(query, principal) as Filter<AuditEvent>);
  }
}
