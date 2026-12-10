import { randomUUID } from 'node:crypto';

import { ORPHAN_ACCOUNT_CLEANUP_HEADER, OrphanAccountCleanupHeader } from '@erp-ocr/contract/auth';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const serviceKey = 'account-deletion-audit-test-service-key';
const oldDate = new Date('2020-01-01');
const cutoff = new Date('2021-01-01');
beforeAll(async () => {
  api = await prepareTestApi({ serviceKey });
  await api.start();
});
afterAll(() => api?.close());
const context = () => ({
  operationId: randomUUID(),
  operator: '維護 operator',
  expectedCreatedAt: oldDate,
  createdBefore: cutoff,
});
const remove = (id: ObjectId, header?: string, key = serviceKey) =>
  api.fetch(`/api/v1/internal/accounts/${id.toHexString()}`, {
    method: 'DELETE',
    headers: {
      'x-service-key': key,
      'x-correlation-id': 'cleanup-test',
      ...(header ? { [ORPHAN_ACCOUNT_CLEANUP_HEADER]: header } : {}),
    },
  });
const seed = async (username: string) => {
  const id = await api.seedUser(username);
  await api.db.collection('authAccounts').updateOne({ _id: id }, { $set: { createdAt: oldDate } });
  return id;
};

it('deletes account/credentials/identity, revokes sessions and audits the operator once in the deletion transaction', async () => {
  const id = await seed('cleanup-target');
  await api.login('cleanup-target');
  const audit = context();
  const header = OrphanAccountCleanupHeader.forward.parse(audit);
  expect((await remove(id, header, 'invalid-key')).status).toBe(401);
  expect((await remove(id, header)).status).toBe(204);
  expect(await api.db.collection('authAccounts').findOne({ _id: id })).toBeNull();
  expect(await api.db.collection('localCredentials').countDocuments({ accountId: id })).toBe(0);
  expect(await api.db.collection('authIdentities').countDocuments({ accountId: id })).toBe(0);
  const session = await api.db.collection('authSessions').findOne({ accountId: id });
  expect(session!.revokedAt).toBeInstanceOf(Date);
  expect(await api.db.collection('refreshTokens').findOne({ sessionId: session!._id })).toMatchObject({
    spentAt: expect.any(Date),
    revokedAt: expect.any(Date),
  });
  const event = await api.db
    .collection('auditEvents')
    .findOne({ action: 'auth.account_deleted', 'target.id': id.toHexString() });
  expect(event).toMatchObject({
    actor: { kind: 'system', name: 'orphan-account-cleanup' },
    outcome: 'succeeded',
    visibility: { kind: 'global' },
    operationId: audit.operationId,
    correlationId: 'cleanup-test',
    data: { reason: 'orphan_cleanup', operator: audit.operator },
  });
  expect(JSON.stringify(event)).not.toContain('password');
  expect(JSON.stringify(event)).not.toContain('cleanup-target');
  expect((await remove(id, header)).status).toBe(204);
  expect(
    await api.db
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_deleted', 'target.id': id.toHexString() }),
  ).toBe(1);
});

it('rejects invalid cleanup metadata, changed creation time, too-recent accounts and future cutoffs', async () => {
  const id = await seed('protected-target');
  expect((await remove(id, 'invalid-json')).status).toBe(400);
  expect(
    (
      await remove(
        id,
        OrphanAccountCleanupHeader.forward.parse({ ...context(), expectedCreatedAt: new Date('2019-01-01') }),
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await remove(
        id,
        OrphanAccountCleanupHeader.forward.parse({ ...context(), createdBefore: new Date('2019-01-01') }),
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await remove(
        id,
        OrphanAccountCleanupHeader.forward.parse({ ...context(), createdBefore: new Date('2999-01-01') }),
      )
    ).status,
  ).toBe(400);
  expect(await api.db.collection('authAccounts').findOne({ _id: id })).toBeTruthy();
  expect(
    await api.db
      .collection('auditEvents')
      .countDocuments({ action: 'auth.account_deleted', 'target.id': id.toHexString() }),
  ).toBe(0);
});

it('rolls back deletion and session invalidation when deletion auditing fails', async () => {
  const id = await seed('rollback-target');
  await api.login('rollback-target');
  const before = await api.db.collection('authAccounts').findOne({ _id: id });
  await api.db.command({ collMod: 'auditEvents', validator: { action: { $ne: 'auth.account_deleted' } } });
  try {
    expect((await remove(id, OrphanAccountCleanupHeader.forward.parse(context()))).status).toBe(500);
    expect(await api.db.collection('authAccounts').findOne({ _id: id })).toEqual(before);
    expect(await api.db.collection('localCredentials').countDocuments({ accountId: id })).toBe(1);
    expect(await api.db.collection('authIdentities').countDocuments({ accountId: id })).toBe(1);
    const session = await api.db.collection('authSessions').findOne({ accountId: id });
    expect(session!.revokedAt).toBeNull();
    expect(await api.db.collection('refreshTokens').findOne({ sessionId: session!._id })).toMatchObject({
      spentAt: null,
    });
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
  expect((await remove(id)).status).toBe(204);
  expect(
    await api.db.collection('auditEvents').findOne({ action: 'auth.account_deleted', 'target.id': id.toHexString() }),
  ).toMatchObject({ data: { reason: 'administrative_delete' } });
});
