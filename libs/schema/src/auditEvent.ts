import { z } from 'zod';

import { AuditEnvelope, AuditOutcome } from './audit';
import { RoleAssignment } from './auth/authorization';
import { User } from './user';

export const UserRolesChangedAuditEvent = AuditEnvelope.extend({
  service: z.literal('core-server'),
  action: z.literal('user.roles_changed'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('user'), id: z.string().min(1).max(512) }),
  data: z.strictObject({
    before: z.strictObject({ roleAssignments: z.array(RoleAssignment) }),
    after: z.strictObject({ roleAssignments: z.array(RoleAssignment) }),
  }),
});
export type UserRolesChangedAuditEvent = z.infer<typeof UserRolesChangedAuditEvent>;

export const UserCreatedAuditEvent = AuditEnvelope.extend({
  service: z.literal('core-server'),
  action: z.literal('user.created'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('user'), id: z.string().min(1).max(512) }),
  data: z.strictObject({ after: User.pick({ name: true, status: true, roleAssignments: true }) }),
});
export type UserCreatedAuditEvent = z.infer<typeof UserCreatedAuditEvent>;

export const UserNameChangedAuditEvent = AuditEnvelope.extend({
  service: z.literal('core-server'),
  action: z.literal('user.name_changed'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('user'), id: z.string().min(1).max(512) }),
  data: z.strictObject({ before: User.pick({ name: true }), after: User.pick({ name: true }) }),
});
export type UserNameChangedAuditEvent = z.infer<typeof UserNameChangedAuditEvent>;

export const UserStatusChangedAuditEvent = AuditEnvelope.extend({
  service: z.literal('core-server'),
  action: z.literal('user.status_changed'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('user'), id: z.string().min(1).max(512) }),
  data: z.strictObject({
    before: User.pick({ status: true }),
    after: User.pick({ status: true }),
    reason: z.enum(['administrative_change', 'deletion']),
  }),
});
export type UserStatusChangedAuditEvent = z.infer<typeof UserStatusChangedAuditEvent>;

export const UserDeletedAuditEvent = AuditEnvelope.extend({
  service: z.literal('core-server'),
  action: z.literal('user.deleted'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('user'), id: z.string().min(1).max(512) }),
  data: z.strictObject({ before: User.pick({ name: true, status: true, roleAssignments: true }) }),
});
export type UserDeletedAuditEvent = z.infer<typeof UserDeletedAuditEvent>;

export const AuditEvent = z.discriminatedUnion('action', [
  UserRolesChangedAuditEvent,
  UserCreatedAuditEvent,
  UserNameChangedAuditEvent,
  UserStatusChangedAuditEvent,
  UserDeletedAuditEvent,
]);
export type AuditEvent = z.infer<typeof AuditEvent>;
