import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
let adminId: ObjectId;
let targetId: ObjectId;
beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  adminId = (await api.seedUser())._id;
  targetId = (await api.seedUser([], 'target'))._id;
  await api.login();
});
afterAll(() => api?.close());
const request = (id: ObjectId, method: string, body?: unknown, suffix = '') =>
  api.fetch(`/api/v1/users/${id.toHexString()}${suffix}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'lifecycle-request' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const events = (id: ObjectId) => api.db.collection('auditEvents').find({ 'target.id': id.toHexString() }).toArray();

it('records profile and role changes as independent operations and suppresses no-op repeats', async () => {
  const namePatch = { name: 'Renamed' };
  const rolePatch = { roleAssignments: [{ role: 'viewer', scope: { kind: 'global' } }] };
  const nameResponse = await request(targetId, 'PATCH', namePatch);
  const rolesResponse = await request(targetId, 'PUT', rolePatch, '/role-assignments');
  expect(nameResponse.status).toBe(200);
  expect(rolesResponse.status).toBe(200);
  expect(nameResponse.headers.get('x-operation-id')).not.toBe(rolesResponse.headers.get('x-operation-id'));
  const rows = await events(targetId);
  expect(rows.map(({ action }) => action).sort((a, b) => a.localeCompare(b))).toEqual([
    'user.name_changed',
    'user.roles_changed',
  ]);
  expect(rows.find(({ action }) => action === 'user.name_changed')).toMatchObject({
    operationId: nameResponse.headers.get('x-operation-id'),
    actor: { kind: 'principal', userId: adminId },
    correlationId: 'lifecycle-request',
    data: { before: { name: 'target' }, after: { name: 'Renamed' } },
  });
  expect(rows.find(({ action }) => action === 'user.roles_changed')).toMatchObject({
    operationId: rolesResponse.headers.get('x-operation-id'),
  });
  const before = await api.db.collection('users').findOne({ _id: targetId });
  expect((await request(targetId, 'PATCH', namePatch)).status).toBe(200);
  expect((await request(targetId, 'PUT', rolePatch, '/role-assignments')).status).toBe(200);
  expect(await events(targetId)).toHaveLength(2);
  expect((await api.db.collection('users').findOne({ _id: targetId }))!.updatedAt).toEqual(before!.updatedAt);
});

it('rolls back a failed profile change while preserving a separately committed role change', async () => {
  const before = await api.db.collection('users').findOne({ _id: targetId });
  const count = (await events(targetId)).length;
  await api.db.command({ collMod: 'auditEvents', validator: { action: { $ne: 'user.name_changed' } } });
  try {
    expect((await request(targetId, 'PATCH', { name: 'Must roll back' })).status).toBe(500);
    expect(await api.db.collection('users').findOne({ _id: targetId })).toEqual(before);
    expect(await events(targetId)).toHaveLength(count);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
});

it('audits actual status transitions, preserves token boundaries on retries and audits deletion once', async () => {
  const id = (await api.seedUser([], 'lifecycle-target'))._id;
  const deactivated = await request(id, 'POST', undefined, '/deactivate');
  expect(deactivated.status).toBe(204);
  const inactive = await api.db.collection('users').findOne({ _id: id });
  expect((await events(id))[0]).toMatchObject({
    action: 'user.status_changed',
    operationId: deactivated.headers.get('x-operation-id'),
    data: { before: { status: 'active' }, after: { status: 'deactivated' }, reason: 'administrative_change' },
  });
  expect((await request(id, 'POST', undefined, '/deactivate')).status).toBe(204);
  expect(await api.db.collection('users').findOne({ _id: id })).toEqual(inactive);
  expect(await events(id)).toHaveLength(1);
  expect((await request(id, 'POST', undefined, '/activate')).status).toBe(204);
  expect((await request(id, 'POST', undefined, '/activate')).status).toBe(204);
  expect(await events(id)).toHaveLength(2);
  expect((await api.db.collection('users').findOne({ _id: id }))!.authTokensValidAfter).toEqual(
    inactive!.authTokensValidAfter,
  );
  const deleted = await request(id, 'DELETE');
  expect(deleted.status).toBe(204);
  const rows = await events(id);
  expect(rows.filter(({ action }) => action === 'user.status_changed')).toHaveLength(3);
  expect(rows.find(({ action, data }) => action === 'user.status_changed' && data.reason === 'deletion')).toMatchObject(
    { operationId: deleted.headers.get('x-operation-id') },
  );
  expect(rows.find(({ action }) => action === 'user.deleted')).toMatchObject({
    operationId: deleted.headers.get('x-operation-id'),
    actor: { userId: adminId },
    data: { before: { name: 'lifecycle-target', status: 'deactivated', roleAssignments: [] } },
  });
  expect((await request(id, 'DELETE')).status).toBe(204);
  expect(await events(id)).toHaveLength(rows.length);
});

it('keeps deletion preparation committed when final deletion audit fails, then resumes by desired state', async () => {
  const id = (await api.seedUser([], 'delete-rollback'))._id;
  await api.db.command({ collMod: 'auditEvents', validator: { action: { $ne: 'user.deleted' } } });
  try {
    expect((await request(id, 'DELETE')).status).toBe(500);
    expect(await api.db.collection('users').findOne({ _id: id })).toMatchObject({
      status: 'deactivated',
      authTokensValidAfter: expect.any(Date),
    });
    expect((await events(id)).map(({ action }) => action)).toEqual(['user.status_changed']);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
  expect((await request(id, 'DELETE')).status).toBe(204);
  expect(await api.db.collection('users').findOne({ _id: id })).toBeNull();
  expect((await events(id)).map(({ action }) => action).sort((a, b) => a.localeCompare(b))).toEqual([
    'user.deleted',
    'user.status_changed',
  ]);
});

it('rolls status changes back on audit failure and keeps guards free of success events', async () => {
  const id = (await api.seedUser([], 'status-rollback'))._id;
  const before = await api.db.collection('users').findOne({ _id: id });
  await api.db.command({ collMod: 'auditEvents', validator: { action: { $ne: 'user.status_changed' } } });
  try {
    expect((await request(id, 'POST', undefined, '/deactivate')).status).toBe(500);
    expect(await api.db.collection('users').findOne({ _id: id })).toEqual(before);
    expect(await events(id)).toEqual([]);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
  expect((await request(adminId, 'POST', undefined, '/deactivate')).status).toBe(409);
  expect((await request(adminId, 'DELETE')).status).toBe(409);
  expect((await request(adminId, 'PUT', { roleAssignments: [] }, '/role-assignments')).status).toBe(409);
  expect(await events(adminId)).toEqual([]);
  expect((await api.db.collection('users').findOne({ _id: adminId }))!.name).toBe('admin');
});
