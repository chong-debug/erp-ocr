import { randomUUID } from 'node:crypto';

import { UserRepository } from '@erp-ocr/db/core';
import { container } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { ROLE_PERMISSIONS } from '../../src/auth/rbac';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'viewer');
  await api.seedUser(
    [{ role: 'admin', scope: { kind: 'resource', resourceType: 'site', resourceId: new ObjectId().toHexString() } }],
    'scoped',
  );
  await api.seedUser();
  const deactivated = await api.seedUser(undefined, 'deactivated');
  const userRepository = await container.resolve(UserRepository);
  await userRepository.persist({ ...deactivated, status: 'deactivated' });
});
afterAll(() => api?.close());

it('requires a global grant and fails closed when service provisioning is unconfigured', async () => {
  const post = () =>
    api.fetch('/api/v1/users/local', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: randomUUID(),
        username: 'new-user',
        password: 'test-password-123',
        name: 'New User',
      }),
    });
  expect((await post()).status).toBe(401);
  await api.login('viewer');
  expect((await post()).status).toBe(403);
  await api.login('scoped');
  expect((await post()).status).toBe(403);
  await api.login();
  expect((await post()).status).toBe(502);
  expect(await api.db.collection('users').countDocuments()).toBe(4);
});

it('returns permission-protected offset pages with list responses', async () => {
  api.token = undefined;
  expect((await api.fetch('/api/v1/users/?limit=2')).status).toBe(401);
  await api.login('viewer');
  expect((await api.fetch('/api/v1/users/?limit=2')).status).toBe(403);

  await api.login();
  const firstPage = await api.fetch('/api/v1/users/?limit=2&offset=0');
  expect(firstPage.status).toBe(200);
  const first = (await firstPage.json()) as {
    items: { _id: string; name: string; status: string; roleAssignments: unknown[]; authAccount: null }[];
    total: number;
  };
  expect(first.items).toHaveLength(2);
  expect(first.total).toBe(4);
  expect(first.items[0]).toMatchObject({
    name: expect.any(String),
    status: expect.any(String),
    roleAssignments: expect.any(Array),
    authAccount: null,
  });
  expect('authSubject' in first.items[0]!).toBe(false);

  const secondPage = await api.fetch('/api/v1/users/?limit=2&offset=2');
  expect(secondPage.status).toBe(200);
  const second = (await secondPage.json()) as { items: { _id: string }[]; total: number };
  expect(second.items).toHaveLength(2);
  expect(second.items.some(({ _id }) => first.items.some((user) => user._id === _id))).toBe(false);
  expect(second.total).toBe(4);

  const sorted = await api.fetch('/api/v1/users/?sort=-status,-name');
  expect(sorted.status).toBe(200);
  expect(((await sorted.json()) as { items: { name: string }[] }).items.map(({ name }) => name)).toEqual([
    'deactivated',
    'viewer',
    'scoped',
    'admin',
  ]);
  const ascending = await api.fetch('/api/v1/users/?sort=name');
  expect(((await ascending.json()) as { items: { name: string }[] }).items.map(({ name }) => name)).toEqual([
    'admin',
    'deactivated',
    'scoped',
    'viewer',
  ]);

  const deactivated = await api.fetch('/api/v1/users/?status=deactivated');
  expect(deactivated.status).toBe(200);
  expect(await deactivated.json()).toMatchObject({
    items: [{ name: 'deactivated', status: 'deactivated' }],
    total: 1,
  });
});

it('reads and updates profiles, preserves the last administrator, and applies idempotent status changes and deletion', async () => {
  await api.login();
  const target = await api.seedUser([], 'managed-profile');
  const request = (id: ObjectId, method = 'GET', body?: unknown, suffix = '') =>
    api.fetch(`/api/v1/users/${id.toHexString()}${suffix}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const initial = await request(target._id);
  expect(initial.status).toBe(200);
  expect(await initial.json()).toMatchObject({ name: 'managed-profile', authAccount: null });
  const updated = await request(target._id, 'PATCH', { name: 'Renamed Profile' });
  expect(updated.status).toBe(200);
  expect(await updated.json()).toMatchObject({ name: 'Renamed Profile', roleAssignments: [] });
  expect((await request(target._id, 'PATCH', {})).status).toBe(200);

  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await request(target._id, 'POST', undefined, '/deactivate')).status).toBe(204);
    expect(await api.db.collection('users').findOne({ _id: target._id })).toMatchObject({
      status: 'deactivated',
      authTokensValidAfter: expect.any(Date),
    });
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await request(target._id, 'POST', undefined, '/activate')).status).toBe(204);
    expect(await api.db.collection('users').findOne({ _id: target._id })).toMatchObject({ status: 'active' });
  }

  const admin = await api.db.collection('users').findOne({ name: 'admin' });
  const lastAdmin = await request(admin!._id, 'PUT', { roleAssignments: [] }, '/role-assignments');
  expect(lastAdmin.status).toBe(409);
  expect(await lastAdmin.json()).toMatchObject({ code: 'core.last_active_global_administrator' });
  expect((await request(admin!._id, 'POST', undefined, '/deactivate')).status).toBe(409);
  expect((await request(admin!._id, 'DELETE')).status).toBe(409);
  expect(await api.db.collection('users').findOne({ _id: admin!._id })).toMatchObject({
    status: 'active',
    roleAssignments: [{ role: 'admin', scope: { kind: 'global' } }],
  });

  expect((await request(target._id, 'DELETE')).status).toBe(204);
  expect((await request(target._id, 'DELETE')).status).toBe(204);
  expect(await api.db.collection('users').findOne({ _id: target._id })).toBeNull();
  expect((await request(target._id)).status).toBe(404);
  expect((await request(target._id, 'PATCH', { name: 'Missing' })).status).toBe(404);
  expect((await request(target._id, 'POST', undefined, '/activate')).status).toBe(404);
  expect((await request(target._id, 'POST', undefined, '/deactivate')).status).toBe(404);
});

it('enforces independent profile and role-assignment grants and rejects combined edits', async () => {
  const target = await api.seedUser([], 'permission-target');
  const request = (suffix: string, method: string, body: unknown) =>
    api.fetch(`/api/v1/users/${target._id.toHexString()}${suffix}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const assignments = [{ role: 'viewer', scope: { kind: 'global' } }];
  const previous = ROLE_PERMISSIONS.viewer;
  try {
    await api.login('viewer');
    ROLE_PERMISSIONS.viewer = new Set(['users:update-profile']);
    expect((await request('', 'PATCH', { name: 'Profile Editor' })).status).toBe(200);
    expect((await request('/role-assignments', 'PUT', { roleAssignments: assignments })).status).toBe(403);
    expect((await request('', 'PATCH', { name: 'Must not change', roleAssignments: assignments })).status).toBe(400);
    expect(await api.db.collection('users').findOne({ _id: target._id })).toMatchObject({
      name: 'Profile Editor',
      roleAssignments: [],
    });

    ROLE_PERMISSIONS.viewer = new Set(['users:update-role-assignment']);
    expect((await request('', 'PATCH', { name: 'Must not change' })).status).toBe(403);
    expect((await request('/role-assignments', 'PUT', { roleAssignments: assignments })).status).toBe(200);
    expect((await request('/role-assignments', 'PUT', { name: 'Must not change', roleAssignments: [] })).status).toBe(
      400,
    );
    expect(await api.db.collection('users').findOne({ _id: target._id })).toMatchObject({
      name: 'Profile Editor',
      roleAssignments: assignments,
    });
    expect((await request('/role-assignments', 'PUT', { roleAssignments: [] })).status).toBe(200);
    expect(await api.db.collection('users').findOne({ _id: target._id })).toMatchObject({ roleAssignments: [] });

    await api.login('scoped');
    expect((await request('', 'PATCH', { name: 'Must not change' })).status).toBe(403);
    expect((await request('/role-assignments', 'PUT', { roleAssignments: assignments })).status).toBe(403);
    expect(
      await api.db
        .collection('auditEvents')
        .countDocuments({ 'target.id': target._id.toHexString(), action: 'user.name_changed' }),
    ).toBe(1);
    expect(
      await api.db
        .collection('auditEvents')
        .countDocuments({ 'target.id': target._id.toHexString(), action: 'user.roles_changed' }),
    ).toBe(2);
  } finally {
    ROLE_PERMISSIONS.viewer = previous;
  }
});
