import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const serviceKey = 'account-provisioning-audit-service-key';
beforeAll(async () => {
  api = await prepareTestApi({ serviceKey });
  await api.start();
});
afterAll(() => api?.close());
const input = (username: string) => ({ requestId: randomUUID(), username, password: 'secret-password-123' });
const create = (body: unknown, key = serviceKey) =>
  api.fetch('/api/v1/internal/accounts/local', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-service-key': key },
    body: JSON.stringify(body),
  });

it('commits account creation with trusted context and one administrative event across concurrent retries', async () => {
  const body = {
    ...input('concurrent-account'),
    auditContext: {
      operationId: randomUUID(),
      actor: { kind: 'principal', issuer: 'trusted-core', subject: 'operator' },
      correlationId: 'original-request',
    },
  };
  const responses = await Promise.all(Array.from({ length: 6 }, () => create(body)));
  for (const response of responses) expect(response.status).toBe(200);
  const results = await Promise.all(
    responses.map((response) => response.json() as Promise<{ accountId: string; operationId: string }>),
  );
  expect(new Set(results.map(({ accountId }) => accountId)).size).toBe(1);
  expect(results.every(({ operationId }) => operationId === body.auditContext.operationId)).toBe(true);
  const event = await api.db
    .collection('auditEvents')
    .findOne({ action: 'auth.account_created', 'data.requestId': body.requestId });
  expect(event).toMatchObject({
    operationId: body.auditContext.operationId,
    actor: body.auditContext.actor,
    correlationId: 'original-request',
    outcome: 'succeeded',
    visibility: { kind: 'global' },
    target: { type: 'account', id: results[0]!.accountId },
    data: { requestId: body.requestId },
  });
  expect(await api.db.collection('auditEvents').countDocuments({ 'data.requestId': body.requestId })).toBe(1);
  const retry = await create({
    ...body,
    auditContext: { ...body.auditContext, correlationId: 'retry-request', operationId: randomUUID() },
  });
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual(results[0]);
  expect(await api.db.collection('auditEvents').findOne({ _id: event!._id })).toEqual(event);
  expect((await create({ ...body, password: 'different-password' })).status).toBe(409);
  expect((await create({ ...body, username: 'different-username' })).status).toBe(409);
  expect((await create(body, 'invalid-key')).status).toBe(401);
  const persisted = JSON.stringify(await api.db.collection('auditEvents').find({}).toArray());
  expect(persisted).not.toContain(body.password);
  expect(persisted).not.toContain(body.username);
  expect(persisted).not.toContain('passwordHash');
});

it('rolls back credentials, identity and account when administrative audit insertion fails', async () => {
  const body = input('rollback-account');
  await api.db.command({ collMod: 'auditEvents', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  try {
    expect((await create(body)).status).toBe(500);
    expect(await api.db.collection('authAccounts').countDocuments({ creationRequestId: body.requestId })).toBe(0);
    expect(await api.db.collection('localCredentials').countDocuments({ username: body.username })).toBe(0);
    expect(await api.db.collection('authIdentities').countDocuments({ subject: body.username })).toBe(0);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
  expect((await create(body)).status).toBe(200);
});

it('recovers an existing account without fabricating a historical creation event', async () => {
  const accountId = await api.seedUser('legacy-account');
  const body = { requestId: randomUUID(), username: 'legacy-account', password: 'test-password-123' };
  await api.db
    .collection('authAccounts')
    .updateOne({ _id: accountId }, { $set: { creationRequestId: body.requestId } });
  const response = await create(body);
  expect(response.status).toBe(200);
  const result = (await response.json()) as { accountId: string; operationId: string };
  expect(result.accountId).toBe(accountId.toHexString());
  expect(result.operationId).toEqual(expect.any(String));
  expect(await api.db.collection('auditEvents').countDocuments({ 'data.requestId': body.requestId })).toBe(0);
});
