import { randomUUID } from 'node:crypto';

import type { AuthAuditPageResponse } from '@erp-ocr/contract/auth';
import type { AuditCountQuery, AuditQuery } from '@erp-ocr/contract/shared';
import { AuthAuditEventRepository } from '@erp-ocr/db/auth';
import type { AuthAuditEvent } from '@erp-ocr/schema';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import type { ObjectId } from 'bson';
import type { Filter } from 'mongodb';

import { AppConfig } from '../config';

type EventInput = AuthAuditEvent extends infer E
  ? E extends AuthAuditEvent
    ? Pick<E, 'action' | 'outcome' | 'actor' | 'data' | 'target'>
    : never
  : never;

export class AuthAuditService {
  @Inject() declare private authAuditEventRepository: AuthAuditEventRepository;
  @Inject() declare private logger: Logger;
  @Inject() declare private config: AppConfig;

  principal(accountId: ObjectId) {
    return { kind: 'principal' as const, issuer: this.config.authIssuer, subject: accountId.toHexString() };
  }

  async record(event: EventInput, correlationId?: string, operationId: string = randomUUID()) {
    try {
      await this.authAuditEventRepository.create({
        ...event,
        schemaVersion: 1,
        service: 'auth-server',
        visibility: { kind: 'global' },
        operationId,
        occurredAt: new Date(),
        recordedAt: new Date(),
        correlationId,
      });
    } catch (error) {
      this.logger.error(error, { action: event.action, correlationId });
    }
  }

  async list(query: AuditQuery): Promise<AuthAuditPageResponse> {
    let filter = this.filter(query);
    if (query.cursor) {
      const { recordedAt, _id } = query.cursor;
      filter = { $and: [filter, { $or: [{ recordedAt: { $lt: recordedAt } }, { recordedAt, _id: { $lt: _id } }] }] };
    }
    const rows = await this.authAuditEventRepository.find(filter, {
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

  count(query: AuditCountQuery) {
    return this.authAuditEventRepository.count(this.filter(query));
  }

  private filter(query: AuditCountQuery): Filter<AuthAuditEvent> {
    const filters: Filter<AuthAuditEvent>[] = [];
    if (query.operationId) filters.push({ operationId: query.operationId });
    const { from, to } = query;
    if (from || to) filters.push({ recordedAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } });
    if (query.actorIssuer) filters.push({ 'actor.kind': 'principal', 'actor.issuer': query.actorIssuer });
    if (query.actorSubject) filters.push({ 'actor.kind': 'principal', 'actor.subject': query.actorSubject });
    if (query.action) filters.push({ action: query.action as AuthAuditEvent['action'] });
    if (query.outcome) filters.push({ outcome: query.outcome as AuthAuditEvent['outcome'] });
    if (query.targetType) filters.push({ 'target.type': query.targetType });
    if (query.targetId) filters.push({ 'target.id': query.targetId });
    return filters.length ? { $and: filters } : {};
  }
}
