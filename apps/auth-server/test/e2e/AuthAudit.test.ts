import { randomUUID } from 'node:crypto';

import { AuditCursor } from '@erp-ocr/contract/shared';
import { AuthAuditEventRepository } from '@erp-ocr/db/auth';
import type { AuthAuditEvent } from '@erp-ocr/schema';
import { container } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

const serviceKey = 'authentication-audit-test-service-key';
let api: TestApi;
let accountId: ObjectId;
beforeAll(async () => {
  api = await prepareTestApi({ serviceKey });
  await api.start();
  accountId = await api.seedUser();
});
afterAll(() => api?.close());

const post = (path: string, body = {}, cookie?: string) =>
  api.fetch(`/api/v1/auth/${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-correlation-id': 'auth-audit-request',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
const login = () => post('local/login', { username: 'admin', password: 'test-password-123' });
const cookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .find((entry) => entry.startsWith('refresh='))!
    .split(';')[0]!;
const events = (action: AuthAuditEvent['action']) =>
  api.db.collection<AuthAuditEvent>('auditEvents').find({ action }).toArray();
const internal = (path: string, method: string, body?: unknown) =>
  api.fetch(`/api/v1/internal/accounts/${path}`, {
    method,
    headers: { 'x-service-key': serviceKey, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

it('records successful and anonymous failed logins without credentials or attempted usernames', async () => {
  const response = await login();
  expect(response.status).toBe(200);
  const success = (await events('auth.login_succeeded'))[0]!;
  expect(success).toMatchObject({
    service: 'auth-server',
    outcome: 'succeeded',
    visibility: { kind: 'global' },
    actor: { kind: 'principal', issuer: api.config.authIssuer, subject: accountId.toHexString() },
    target: { type: 'session' },
    correlationId: 'auth-audit-request',
    occurredAt: expect.any(Date),
    recordedAt: expect.any(Date),
    operationId: expect.any(String),
    data: { provider: 'local' },
  });
  expect((await post('local/login', { username: 'secret-attempt', password: 'secret-password' })).status).toBe(401);
  expect((await post('local/login', { username: 'admin', password: 'wrong-password' })).status).toBe(401);
  const failures = await events('auth.login_failed');
  expect(failures).toHaveLength(2);
  for (const event of failures) {
    expect(event).toMatchObject({
      actor: { kind: 'anonymous' },
      outcome: 'failed',
      data: { reason: 'invalid_credentials' },
    });
    expect(event.target).toBeUndefined();
  }
  const serialized = JSON.stringify(await api.db.collection('auditEvents').find({}).toArray());
  for (const secret of [
    'secret-attempt',
    'secret-password',
    'wrong-password',
    'test-password-123',
    'tokenHash',
    'passwordHash',
  ])
    expect(serialized).not.toContain(secret);
  expect(serialized).not.toContain(cookie(response).slice('refresh='.length));
});

it('records throttled attempts and inactive accounts as anonymous failures', async () => {
  for (let attempt = 0; attempt < 5; attempt++)
    await post('local/login', { username: 'locked-user', password: 'wrong-password' });
  expect((await post('local/login', { username: 'locked-user', password: 'wrong-password' })).status).toBe(429);
  expect(await api.db.collection('auditEvents').findOne({ 'data.reason': 'throttled' })).toMatchObject({
    actor: { kind: 'anonymous' },
  });
  const before = await api.db.collection('auditEvents').countDocuments({ 'data.reason': 'invalid_credentials' });
  const inactive = await api.seedUser('inactive');
  await api.db.collection('authAccounts').updateOne({ _id: inactive }, { $set: { status: 'deactivated' } });
  expect((await post('local/login', { username: 'inactive', password: 'test-password-123' })).status).toBe(401);
  expect(
    await api.db
      .collection('auditEvents')
      .countDocuments({ actor: { kind: 'anonymous' }, 'data.reason': 'invalid_credentials' }),
  ).toBe(before + 1);
});

it('excludes successful refreshes, records replay attempts and revokes their sessions', async () => {
  const original = cookie(await login());
  const before = await api.db.collection('auditEvents').countDocuments();
  const rotated = await post('refresh', {}, original);
  expect(rotated.status).toBe(200);
  expect(await api.db.collection('auditEvents').countDocuments()).toBe(before);
  expect((await post('refresh', {}, original)).status).toBe(401);
  const replay = (await events('auth.refresh_replay_detected')).at(-1)!;
  expect(replay).toMatchObject({
    outcome: 'denied',
    actor: { kind: 'anonymous' },
    target: { type: 'session' },
    correlationId: 'auth-audit-request',
  });
  expect((await post('refresh', {}, cookie(rotated))).status).toBe(401);
  expect(
    (await api.db.collection('authSessions').findOne({ _id: new ObjectId(replay.target!.id) }))!.revokedAt,
  ).toBeInstanceOf(Date);
  expect((await post('refresh', {}, 'refresh=unknown')).status).toBe(401);
  expect(await events('auth.refresh_replay_detected')).toHaveLength(1);
});

it('records one effective logout under concurrent retries and ignores missing/unknown credentials', async () => {
  const credential = cookie(await login());
  const responses = await Promise.all(Array.from({ length: 4 }, () => post('logout', {}, credential)));
  expect(responses.map(({ status }) => status)).toEqual([204, 204, 204, 204]);
  const rows = await events('auth.logout');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ actor: { kind: 'principal', subject: accountId.toHexString() } });
  expect((await post('logout')).status).toBe(204);
  expect((await post('logout', {}, 'refresh=unknown')).status).toBe(204);
  expect(await events('auth.logout')).toHaveLength(1);
});

it('records account-triggered revocations once per changed session, after commit', async () => {
  const id = await api.seedUser('managed');
  const managedCookie = await api.login('managed');
  const replaysBefore = await events('auth.refresh_replay_detected');
  expect((await internal(`${id.toHexString()}/status`, 'PATCH', { status: 'deactivated' })).status).toBe(200);
  expect((await internal(`${id.toHexString()}/status`, 'PATCH', { status: 'deactivated' })).status).toBe(200);
  expect(await events('auth.session_revoked')).toHaveLength(1);
  expect((await post('refresh', {}, managedCookie)).status).toBe(401);
  expect(await events('auth.refresh_replay_detected')).toHaveLength(replaysBefore.length);
  expect((await events('auth.session_revoked'))[0]).toMatchObject({
    actor: { kind: 'system', name: 'internal-account-api' },
    data: { reason: 'account_deactivated' },
  });
  expect((await internal(`${id.toHexString()}/status`, 'PATCH', { status: 'active' })).status).toBe(200);
  await api.login('managed');
  expect((await internal(id.toHexString(), 'DELETE')).status).toBe(204);
  expect((await internal(id.toHexString(), 'DELETE')).status).toBe(204);
  expect(await events('auth.session_revoked')).toHaveLength(2);
  expect((await events('auth.session_revoked')).at(-1)).toMatchObject({ data: { reason: 'account_deleted' } });
});

it('does not emit successful revocation events for an aborted account transaction', async () => {
  const id = await api.seedUser('transaction-aborted');
  await api.login('transaction-aborted');
  const before = await events('auth.session_revoked');
  await api.db.command({ collMod: 'refreshTokens', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  try {
    expect((await internal(`${id.toHexString()}/status`, 'PATCH', { status: 'deactivated' })).status).toBe(500);
    expect(await api.db.collection('authAccounts').findOne({ _id: id })).toMatchObject({ status: 'active' });
    expect(await api.db.collection('authSessions').countDocuments({ accountId: id, revokedAt: null })).toBe(1);
    expect(await events('auth.session_revoked')).toHaveLength(before.length);
  } finally {
    await api.db.command({ collMod: 'refreshTokens', validator: {} });
  }
});

it('records account validation revocation when an account becomes inactive before refresh', async () => {
  const id = await api.seedUser('stale');
  const credential = await api.login('stale');
  await api.db.collection('authAccounts').updateOne({ _id: id }, { $set: { status: 'deactivated' } });
  expect((await post('refresh', {}, credential)).status).toBe(401);
  expect(await api.db.collection('auditEvents').findOne({ 'data.reason': 'account_inactive' })).toMatchObject({
    actor: { kind: 'system', name: 'session-validation' },
  });
});

it('continues authentication, logout, replay denial and administrative revocation if audit insertion fails', async () => {
  await api.db.command({ collMod: 'auditEvents', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  try {
    const credential = cookie(await login());
    expect((await post('logout', {}, credential)).status).toBe(204);
    expect((await post('refresh', {}, credential)).status).toBe(401);
    const original = cookie(await login());
    const rotated = await post('refresh', {}, original);
    expect(rotated.status).toBe(200);
    expect((await post('refresh', {}, original)).status).toBe(401);
    expect((await post('refresh', {}, cookie(rotated))).status).toBe(401);
    expect((await post('local/login', { username: 'unknown', password: 'wrong-password' })).status).toBe(401);
    const id = await api.seedUser('audit-unavailable');
    await api.login('audit-unavailable');
    // No account status change: revocation's security event remains best effort.
    await api.db.collection('authAccounts').updateOne({ _id: id }, { $set: { status: 'deactivated' } });
    expect((await internal(`${id.toHexString()}/status`, 'PATCH', { status: 'deactivated' })).status).toBe(200);
    expect(await api.db.collection('authSessions').countDocuments({ accountId: id, revokedAt: null })).toBe(0);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
});

it('protects both query endpoints and preserves typed cursors, filtering and independent counts', async () => {
  for (const path of ['', '/-/count']) {
    for (const key of ['', 'wrong-key'])
      expect(
        (await api.fetch(`/api/v1/internal/audit/authentication${path}`, { headers: { 'x-service-key': key } })).status,
      ).toBe(401);
  }
  const repo = await container.resolve(AuthAuditEventRepository);
  const recordedAt = new Date('2026-01-01');
  for (let i = 0; i < 3; i++)
    await repo.create({
      schemaVersion: 1,
      service: 'auth-server',
      action: 'auth.logout',
      outcome: 'succeeded',
      actor: { kind: 'principal', issuer: 'fixture', subject: 'fixture-subject' },
      target: { type: 'session', id: 'fixture-session' },
      visibility: { kind: 'global' },
      operationId: randomUUID(),
      occurredAt: recordedAt,
      recordedAt,
      data: {},
    });
  const filters = new URLSearchParams({
    actorIssuer: 'fixture',
    actorSubject: 'fixture-subject',
    action: 'auth.logout',
    outcome: 'succeeded',
    targetType: 'session',
    targetId: 'fixture-session',
    from: recordedAt.toISOString(),
    to: recordedAt.toISOString(),
  });
  const request = async (params: URLSearchParams, suffix = '') => {
    const response = await api.fetch(`/api/v1/internal/audit/authentication${suffix}?${params.toString()}`, {
      headers: { 'x-service-key': serviceKey },
    });
    expect(response.status).toBe(200);
    return response;
  };
  type Page = { items: { _id: string; recordedAt: string }[]; nextCursor: { _id: string; recordedAt: string } | null };
  const pageFilters = new URLSearchParams(filters);
  pageFilters.set('limit', '1');
  const ids = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const page = (await (await request(pageFilters)).json()) as Page;
    expect(page.items).toHaveLength(1);
    ids.add(page.items[0]!._id);
    if (i < 2) {
      const cursor = page.nextCursor!;
      expect(cursor).toBeTruthy();
      pageFilters.set(
        'cursor',
        AuditCursor.forward.parse({ _id: new ObjectId(cursor._id), recordedAt: new Date(cursor.recordedAt) }),
      );
    } else expect(page.nextCursor).toBeNull();
  }
  expect(ids.size).toBe(3);
  expect(await (await request(filters, '/-/count')).json()).toBe(3);
  filters.set('outcome', 'failed');
  expect(await (await request(filters, '/-/count')).json()).toBe(0);
  const reversed = new URLSearchParams({ from: '2099-01-01T00:00:00.000Z', to: recordedAt.toISOString() });
  expect(await (await request(reversed)).json()).toEqual({ items: [], nextCursor: null });
});
