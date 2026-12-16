import { z } from 'zod';

import { AuditEnvelope, AuditOutcome } from './Audit';
import { AuthAccount } from './auth/AuthAccount';

const AuthEnvelope = AuditEnvelope.extend({
  service: z.literal('auth-server'),
  visibility: z.strictObject({ kind: z.literal('global') }),
});
const SessionTarget = z.strictObject({ type: z.literal('session'), id: z.string().min(1).max(512) });

export const LoginSucceededAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.login_succeeded'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: SessionTarget,
  data: z.strictObject({ provider: z.literal('local') }),
});
export type LoginSucceededAuditEvent = z.infer<typeof LoginSucceededAuditEvent>;

export const LoginFailedAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.login_failed'),
  outcome: z.literal(AuditOutcome.enum.failed),
  actor: z.strictObject({ kind: z.literal('anonymous') }),
  data: z.strictObject({ reason: z.enum(['invalid_credentials', 'throttled']) }),
});
export type LoginFailedAuditEvent = z.infer<typeof LoginFailedAuditEvent>;

export const LogoutAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.logout'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: SessionTarget,
  data: z.strictObject({}),
});
export type LogoutAuditEvent = z.infer<typeof LogoutAuditEvent>;

export const SessionRevokedAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.session_revoked'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: SessionTarget,
  data: z.strictObject({ reason: z.enum(['account_deactivated', 'account_deleted', 'account_inactive']) }),
});
export type SessionRevokedAuditEvent = z.infer<typeof SessionRevokedAuditEvent>;

export const RefreshReplayAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.refresh_replay_detected'),
  outcome: z.literal(AuditOutcome.enum.denied),
  actor: z.strictObject({ kind: z.literal('anonymous') }),
  target: SessionTarget,
  data: z.strictObject({}),
});
export type RefreshReplayAuditEvent = z.infer<typeof RefreshReplayAuditEvent>;

export const AccountCreatedAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.account_created'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('account'), id: z.string().min(1).max(512) }),
  data: z.strictObject({ requestId: z.uuid() }),
});
export type AccountCreatedAuditEvent = z.infer<typeof AccountCreatedAuditEvent>;

export const OrphanAccountCleanupDetails = z.strictObject({
  reason: z.literal('orphan_cleanup'),
  operator: z.string().trim().min(1).max(200),
});
export type OrphanAccountCleanupDetails = z.infer<typeof OrphanAccountCleanupDetails>;

export const AccountDeletedAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.account_deleted'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('account'), id: z.string().min(1).max(512) }),
  data: z.discriminatedUnion('reason', [
    z.strictObject({ reason: z.literal('administrative_delete') }),
    OrphanAccountCleanupDetails,
  ]),
});
export type AccountDeletedAuditEvent = z.infer<typeof AccountDeletedAuditEvent>;

export const AccountStatusChangedAuditEvent = AuthEnvelope.extend({
  action: z.literal('auth.account_status_changed'),
  outcome: z.literal(AuditOutcome.enum.succeeded),
  target: z.strictObject({ type: z.literal('account'), id: z.string().min(1).max(512) }),
  data: z.strictObject({ before: AuthAccount.pick({ status: true }), after: AuthAccount.pick({ status: true }) }),
});
export type AccountStatusChangedAuditEvent = z.infer<typeof AccountStatusChangedAuditEvent>;

export const AuthAuditEvent = z.discriminatedUnion('action', [
  AccountStatusChangedAuditEvent,
  AccountCreatedAuditEvent,
  AccountDeletedAuditEvent,
  LoginSucceededAuditEvent,
  LoginFailedAuditEvent,
  LogoutAuditEvent,
  SessionRevokedAuditEvent,
  RefreshReplayAuditEvent,
]);
export type AuthAuditEvent = z.infer<typeof AuthAuditEvent>;
