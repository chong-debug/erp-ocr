import { AuditEnvelope, AuditOutcome } from '@erp-ocr/schema';
import { z } from 'zod';

import { CursorSpec } from './cursorSpec';

export const AuditCursor = CursorSpec(AuditEnvelope.pick({ recordedAt: true, _id: true }).shape);
export type AuditCursor = z.infer<typeof AuditCursor>;

export const AuditCountQuery = z.strictObject({
  operationId: z.uuid().optional(),
  from: z.date().optional(),
  to: z.date().optional(),
  actorIssuer: z.string().min(1).max(2048).optional(),
  actorSubject: z.string().min(1).max(512).optional(),
  action: z.string().min(1).max(128).optional(),
  targetType: z.string().min(1).max(128).optional(),
  targetId: z.string().min(1).max(512).optional(),
  outcome: AuditOutcome.optional(),
});
export type AuditCountQuery = z.infer<typeof AuditCountQuery>;

export const AuditListQuery = AuditCountQuery.extend({
  limit: z.number().int().min(1).max(100).default(50),
  cursor: AuditCursor.optional(),
});
export type AuditListQuery = z.infer<typeof AuditListQuery>;
