import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { Scope } from './auth/authorization';

export const AuditActor = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('principal'),
    issuer: z.string().min(1),
    subject: z.string().min(1),
    userId: objectId().optional(),
  }),
  z.strictObject({ kind: z.literal('system'), name: z.string().min(1) }),
  z.strictObject({ kind: z.literal('anonymous') }),
]);
export type AuditActor = z.infer<typeof AuditActor>;

export const AuditOutcome = z.enum(['succeeded', 'failed', 'denied', 'partial']);
export type AuditOutcome = z.infer<typeof AuditOutcome>;

export const AuditOperationContext = z.strictObject({
  operationId: z.uuid(),
  actor: AuditActor,
  correlationId: z.string().max(200).optional(),
});
export type AuditOperationContext = z.infer<typeof AuditOperationContext>;

/** Derived projects extend this envelope with explicit action/payload pairs. */
export const AuditEnvelope = z.strictObject({
  _id: objectId(),
  schemaVersion: z.literal(1),
  occurredAt: z.date(),
  recordedAt: z.date(),
  service: z.enum(['core-server', 'auth-server']),
  action: z.string().min(1).max(128),
  outcome: AuditOutcome,
  actor: AuditActor,
  target: z.strictObject({ type: z.string().min(1).max(128), id: z.string().min(1).max(512) }).optional(),
  visibility: Scope,
  operationId: z.uuid(),
  correlationId: z.string().max(200).optional(),
});
export type AuditEnvelope = z.infer<typeof AuditEnvelope>;
