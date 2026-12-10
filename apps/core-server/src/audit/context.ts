import { randomUUID } from 'node:crypto';

import { AuditOutcome, type AuditOperationContext } from '@erp-ocr/schema';
import type { ObjectId } from 'bson';

import type { Principal } from '../auth/rbac';

export function principalAuditContext(principal: Principal, correlationId?: string): AuditOperationContext {
  return {
    operationId: randomUUID(),
    correlationId,
    actor: { kind: 'principal', issuer: principal.authIssuer, subject: principal.authSubject, userId: principal._id },
  };
}

export function userAuditEnvelope(userId: ObjectId, context: AuditOperationContext) {
  return {
    schemaVersion: 1 as const,
    service: 'core-server' as const,
    outcome: AuditOutcome.enum.succeeded,
    actor: context.actor,
    operationId: context.operationId,
    correlationId: context.correlationId,
    occurredAt: new Date(),
    recordedAt: new Date(),
    visibility: { kind: 'global' as const },
    target: { type: 'user' as const, id: userId.toHexString() },
  };
}
