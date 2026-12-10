import { randomUUID } from 'node:crypto';

import {
  ACCOUNT_AUDIT_CONTEXT_HEADER,
  AccountAuditContextHeader,
  ORPHAN_ACCOUNT_CLEANUP_HEADER,
  OrphanAccountCleanupHeader,
} from '@erp-ocr/contract/auth';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const serviceKey = 'lifecycle-account-audit-service-key';
const actor = { kind: 'principal' as const, issuer: 'trusted-core', subject: 'administrator', userId: new ObjectId() };
const context = () => ({ operationId: randomUUID(), actor, correlationId: 'trusted-lifecycle-request' });
beforeAll(async () => {
  api = await prepareTestApi({ serviceKey });
  await api.start();
});
afterAll(() => api?.close());
const patch = (id: ObjectId, status: string, auditContext = context()) =>
  api.fetch(`/api/v1/internal/accounts/${id.toHexString()}/status`, {
    method: 'PATCH',
    headers: { 'x-service-key': serviceKey, 'content-type': 'application/json' },
    body: JSON.stringify({ status, auditContext }),
  });
const remove = (id: ObjectId, header: string, extra = {}) =>
  api.fetch(`/api/v1/internal/accounts/${id.toHexString()}`, {
    method: 'DELETE',
    headers: { 'x-service-key': serviceKey, [ACCOUNT_AUDIT_CONTEXT_HEADER]: header, ...extra },
  });

it('audits status transitions and session revocations with the supplied trusted actor/operation, without no-op duplicates', async () => {
  const id = await api.seedUser('status-target');
  await api.login('status-target');
  const audit = context();
  expect((await patch(id, 'deactivated', audit)).status).toBe(200);
  expect(
    await api.db
      .collection('auditEvents')
      .findOne({ action: 'auth.account_status_changed', 'target.id': id.toHexString() }),
  ).toMatchObject({
    actor,
    operationId: audit.operationId,
    correlationId: audit.correlationId,
    data: { before: { status: 'active' }, after: { status: 'deactivated' } },
  });
  expect(
    await api.db.collection('auditEvents').findOne({ action: 'auth.session_revoked', operationId: audit.operationId }),
  ).toMatchObject({ actor, correlationId: audit.correlationId });
  expect((await patch(id, 'deactivated')).status).toBe(200);
  expect(
    await api.db
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_status_changed', 'target.id': id.toHexString() }),
  ).toBe(1);
  expect((await patch(id, 'active')).status).toBe(200);
  expect((await patch(id, 'active')).status).toBe(200);
  expect(
    await api.db
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_status_changed', 'target.id': id.toHexString() }),
  ).toBe(2);
});

it('rolls back account status and revocation when the status audit fails', async () => {
  const id = await api.seedUser('rollback-target');
  await api.login('rollback-target');
  await api.db.command({ collMod: 'auditEvents', validator: { action: { $ne: 'auth.account_status_changed' } } });
  try {
    expect((await patch(id, 'deactivated')).status).toBe(500);
    expect(await api.db.collection('authAccounts').findOne({ _id: id })).toMatchObject({ status: 'active' });
    const session = await api.db.collection('authSessions').findOne({ accountId: id });
    expect(session!.revokedAt).toBeNull();
    expect(await api.db.collection('refreshTokens').findOne({ sessionId: session!._id })).toMatchObject({
      spentAt: null,
    });
    expect(
      await api.db
        .collection('auditEvents')
        .countDocuments({ action: 'auth.account_status_changed', 'target.id': id.toHexString() }),
    ).toBe(0);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
});

it('attributes normal deletion and revocation to the trusted core principal and rejects ambiguous/malformed contexts', async () => {
  const id = await api.seedUser('delete-target');
  await api.login('delete-target');
  const audit = context();
  const header = AccountAuditContextHeader.forward.parse(audit);
  expect((await remove(id, 'invalid-context')).status).toBe(400);
  const created = (await api.db.collection('authAccounts').findOne({ _id: id }))!.createdAt as Date;
  expect(
    (
      await remove(id, header, {
        [ORPHAN_ACCOUNT_CLEANUP_HEADER]: OrphanAccountCleanupHeader.forward.parse({
          operationId: randomUUID(),
          operator: 'operator',
          expectedCreatedAt: created,
          createdBefore: new Date(),
        }),
      })
    ).status,
  ).toBe(400);
  expect((await remove(id, header)).status).toBe(204);
  expect(
    await api.db.collection('auditEvents').findOne({ action: 'auth.account_deleted', 'target.id': id.toHexString() }),
  ).toMatchObject({ actor, operationId: audit.operationId, correlationId: audit.correlationId });
  expect(
    await api.db.collection('auditEvents').findOne({ action: 'auth.session_revoked', operationId: audit.operationId }),
  ).toMatchObject({ actor });
  expect((await remove(id, header)).status).toBe(204);
  expect(
    await api.db
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_deleted', 'target.id': id.toHexString() }),
  ).toBe(1);
});
