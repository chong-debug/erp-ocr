import { randomUUID } from 'node:crypto';

import { auditContr, type AuditListQuery } from '@erp-ocr/contract/core';
import { AuthorizationAuditEventRepository } from '@erp-ocr/db/core';
import { forbidden, notFound } from '@erp-ocr/http';
import { Permission, type AuthorizationDeniedAuditEvent, type ResourceScope, type User } from '@erp-ocr/schema';
import { Controller, KoaDI } from '@jig-software/koa-di';
import { container } from '@jig-software/mini-di';
import { TRestClient } from '@jig-software/trest-client';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';

import { assertPermission } from '../../src/auth/accessControl';
import { prepareTestApi, type TestApi } from './testApi';

const siteA = { kind: 'resource', resourceType: 'site', resourceId: 'A' } as const;
const siteB = { ...siteA, resourceId: 'B' };
const contract = buildContract((c) =>
  c.endpoints({
    change: (e) =>
      e
        .method('POST')
        .path('/fixture/change')
        .prepare((p) => p.body.json(z.object({ id: objectId(), value: z.string() })).annotate<[body: A]>())
        .parse((p) => p.success.object(200, z.object({ changed: z.boolean() }))),
    bareForbidden: (e) =>
      e
        .method('GET')
        .path('/fixture/bare-forbidden')
        .parse((p) => p.success.object(200, z.object({}))),
  }),
);
let api: TestApi;
let admin: User;
let caller: User;
const single = new ObjectId();
const multiple = new ObjectId();
type Fixture = { _id: ObjectId; scopes: ResourceScope[]; value: string };
class FixtureController extends Controller {
  constructor() {
    super();
    this.implement(contract, (r) =>
      r.handlers({
        change: async (body, ctx) => {
          const resource = await api.db.collection<Fixture>('resources').findOne({ _id: body.id });
          if (!resource) throw notFound('fixture', body.id.toHexString());
          assertPermission(ctx, 'settings:update', resource.scopes, {
            type: 'fixture',
            id: resource._id.toHexString(),
          });
          await api.db
            .collection<Fixture>('resources')
            .updateOne({ _id: resource._id }, { $set: { value: body.value } });
          return { changed: true };
        },
        bareForbidden: () => {
          throw forbidden();
        },
      }),
    );
  }
}
beforeAll(async () => {
  api = await prepareTestApi();
  await container.create(KoaDI.controller(FixtureController));
  await api.start();
  admin = await api.seedUser();
  caller = await api.seedUser([], 'caller');
  await api.seedUser([{ role: 'admin', scope: siteA }], 'scope-a');
  await api.seedUser([{ role: 'admin', scope: siteB }], 'scope-b');
  await api.db.collection<Fixture>('resources').insertMany([
    { _id: single, scopes: [siteA, siteA], value: 'unchanged' },
    { _id: multiple, scopes: [siteA, siteB], value: 'unchanged' },
  ]);
});
afterAll(() => api?.close());

const rows = () => api.db.collection<AuthorizationDeniedAuditEvent>('authorizationAuditEvents').find({}).toArray();
const request = (path: string, method = 'GET', body?: unknown, correlationId = randomUUID()) =>
  api.fetch(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-correlation-id': correlationId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const change = (id: ObjectId) =>
  request('/api/v1/fixture/change', 'POST', {
    id: id.toHexString(),
    value: 'secret-request-value',
    actor: 'forged',
    scopes: [siteB],
  });
const client = () =>
  new TRestClient(
    auditContr,
    `http://127.0.0.1:${(api.app.koaApp.server.address() as { port: number }).port}/api/v1`,
  ).use(async (ctx, next) => {
    ctx.request.headers = { ...ctx.request.headers, authorization: `Bearer ${api.token}` };
    await next();
  });
const list = async (query: AuditListQuery) => {
  const [error, page] = await client().actions.listAuthorizationAudit.createDispatcher().dispatch(query);
  expect(error).toBeFalsy();
  return page!;
};

it('records built-in global permission denials once with trusted identity and permission context', async () => {
  await api.login('caller');
  const id = admin._id.toHexString();
  const cases: [string, string, unknown, string][] = [
    ['/runtime-settings', 'GET', undefined, 'settings:read'],
    ['/runtime-settings', 'PATCH', {}, 'settings:update'],
    ['/users/', 'GET', undefined, 'users:read'],
    [`/users/${id}`, 'GET', undefined, 'users:read'],
    [
      '/users/local',
      'POST',
      { requestId: randomUUID(), username: 'denied-user', password: 'secret-password', name: 'Denied' },
      'users:create',
    ],
    [`/users/${id}`, 'PATCH', { name: 'Must not change' }, 'users:update-profile'],
    [`/users/${id}/role-assignments`, 'PUT', { roleAssignments: [] }, 'users:update-role-assignment'],
    [`/users/${id}/activate`, 'POST', undefined, 'users:update-status'],
    [`/users/${id}/deactivate`, 'POST', undefined, 'users:update-status'],
    [`/users/${id}`, 'DELETE', undefined, 'users:delete'],
    ['/audit/business', 'GET', undefined, 'audit:read'],
    ['/audit/business/-/count', 'GET', undefined, 'audit:read'],
    ['/audit/authentication', 'GET', undefined, 'audit:read'],
    ['/audit/authentication/-/count', 'GET', undefined, 'audit:read'],
    ['/audit/authorization', 'GET', undefined, 'audit:read'],
    ['/audit/authorization/-/count', 'GET', undefined, 'audit:read'],
  ];
  for (const [path, method, body, permission] of cases) {
    const correlationId = randomUUID();
    const before = (await rows()).length;
    const response = await request(`/api/v1${path}`, method, body, correlationId);
    expect(response.status, path).toBe(403);
    const events = await rows();
    expect(events).toHaveLength(before + 1);
    expect(events.at(-1)).toMatchObject({
      schemaVersion: 1,
      service: 'core-server',
      action: 'authorization.denied',
      outcome: 'denied',
      actor: { kind: 'principal', issuer: caller.authIssuer, subject: caller.authSubject, userId: caller._id },
      visibility: { kind: 'global' },
      correlationId,
      operationId: expect.any(String),
      occurredAt: expect.any(Date),
      recordedAt: expect.any(Date),
      data: { permission, requestedScopes: [{ kind: 'global' }] },
    });
  }
  expect(await api.db.collection('users').countDocuments()).toBe(4);
  expect((await api.db.collection('users').findOne({ _id: admin._id }))!.name).toBe('admin');
  expect(JSON.stringify(await rows())).not.toContain('secret-password');
});

it('uses trusted resource scopes and protects multi-scope denial details from partial grants', async () => {
  await api.login('caller');
  expect((await change(single)).status).toBe(403);
  expect((await change(multiple)).status).toBe(403);
  const singleEvent = await api.db
    .collection('authorizationAuditEvents')
    .findOne({ 'target.id': single.toHexString() });
  expect(singleEvent).toMatchObject({
    visibility: siteA,
    data: { permission: 'settings:update', requestedScopes: [siteA] },
  });
  const multipleEvent = await api.db
    .collection('authorizationAuditEvents')
    .findOne({ 'target.id': multiple.toHexString() });
  expect(multipleEvent).toMatchObject({ visibility: { kind: 'global' }, data: { requestedScopes: [siteA, siteB] } });
  expect(JSON.stringify([singleEvent, multipleEvent])).not.toContain('secret-request-value');
  expect(JSON.stringify([singleEvent, multipleEvent])).not.toContain('forged');
  expect(await api.db.collection('resources').countDocuments({ value: 'unchanged' })).toBe(2);
  await api.login('scope-a');
  expect((await list({ limit: 50, targetId: single.toHexString() })).items).toHaveLength(1);
  expect((await list({ limit: 50, targetId: multiple.toHexString() })).items).toHaveLength(0);
  await api.login('scope-b');
  expect((await list({ limit: 50, targetId: single.toHexString() })).items).toHaveLength(0);
  await api.login();
  expect((await list({ limit: 50, targetId: multiple.toHexString() })).items).toHaveLength(1);
});

it('excludes unauthenticated requests, successful checks, validation failures, conflicts and unrelated forbidden responses', async () => {
  const before = (await rows()).length;
  api.token = undefined;
  expect((await request('/api/v1/runtime-settings')).status).toBe(401);
  await api.login();
  expect((await request('/api/v1/runtime-settings')).status).toBe(200);
  expect((await change(single)).status).toBe(200);
  expect(
    (await request(`/api/v1/users/${admin._id.toHexString()}/role-assignments`, 'PUT', { roleAssignments: [] })).status,
  ).toBe(409);
  expect((await request('/api/v1/users/not-an-id', 'PATCH', { name: 'Invalid' })).status).toBe(400);
  expect((await request('/api/v1/fixture/bare-forbidden')).status).toBe(403);
  expect((await request('/api/v1/missing')).status).toBe(404);
  expect(await rows()).toHaveLength(before);
  expect((await request('/api/v1/audit/security')).status).toBe(404);
});

it('keeps denied operations forbidden if audit insertion fails', async () => {
  await api.login('caller');
  const before = (await rows()).length;
  await api.db.command({
    collMod: 'authorizationAuditEvents',
    validator: { $jsonSchema: { required: ['testBlockedField'] } },
  });
  try {
    expect((await request('/api/v1/runtime-settings', 'PATCH', {})).status).toBe(403);
    expect((await change(multiple)).status).toBe(403);
    expect((await api.db.collection('resources').findOne({ _id: multiple }))!.value).toBe('unchanged');
    expect(await rows()).toHaveLength(before);
  } finally {
    await api.db.command({ collMod: 'authorizationAuditEvents', validator: {} });
  }
});

it('applies filters, deterministic typed cursors and matching independent counts without exposing other scopes', async () => {
  const recordedAt = new Date('2026-01-01');
  const repo = await container.resolve(AuthorizationAuditEventRepository);
  for (const visibility of [siteA, siteA, siteB, { kind: 'global' } as const])
    await repo.create({
      schemaVersion: 1,
      service: 'core-server',
      action: 'authorization.denied',
      outcome: 'denied',
      actor: { kind: 'principal', issuer: caller.authIssuer, subject: caller.authSubject, userId: caller._id },
      target: { type: 'fixture', id: 'cursor-fixture' },
      visibility,
      operationId: randomUUID(),
      occurredAt: recordedAt,
      recordedAt,
      data: { permission: 'settings:update', requestedScopes: [visibility] },
    });
  const filters = {
    from: recordedAt,
    to: recordedAt,
    actorIssuer: caller.authIssuer,
    actorSubject: caller.authSubject,
    targetType: 'fixture',
    targetId: 'cursor-fixture',
    action: 'authorization.denied',
    outcome: 'denied' as const,
  };
  await api.login('scope-a');
  const first = await list({ ...filters, limit: 1 });
  expect(first.nextCursor!.recordedAt).toBeInstanceOf(Date);
  expect(first.items[0]!.visibility).toEqual(siteA);
  const second = await list({ ...filters, limit: 1, cursor: first.nextCursor! });
  expect(second.items[0]!.visibility).toEqual(siteA);
  expect(second.items[0]!._id.toHexString()).not.toBe(first.items[0]!._id.toHexString());
  expect(second.nextCursor).toBeNull();
  const [error, count] = await client().actions.countAuthorizationAudit.createDispatcher().dispatch(filters);
  expect(error).toBeFalsy();
  expect(count).toBe(2);
  await api.login();
  expect((await list({ ...filters, limit: 50 })).items).toHaveLength(4);
  const [globalError, globalCount] = await client()
    .actions.countAuthorizationAudit.createDispatcher()
    .dispatch(filters);
  expect(globalError).toBeFalsy();
  expect(globalCount).toBe(4);
  expect((await list({ ...filters, outcome: 'succeeded', limit: 50 })).items).toEqual([]);
  const reversed = { ...filters, from: new Date('2099-01-01') };
  expect(await list({ ...reversed, limit: 50 })).toEqual({ items: [], nextCursor: null });
  const [emptyError, emptyCount] = await client().actions.countAuthorizationAudit.createDispatcher().dispatch(reversed);
  expect(emptyError).toBeFalsy();
  expect(emptyCount).toBe(0);
});

it('keeps historical permission names readable in audit history without accepting them as current grants', async () => {
  const repo = await container.resolve(AuthorizationAuditEventRepository);
  for (const permission of ['users:update', 'users:status'] as const) {
    expect(Permission.safeParse(permission).success).toBe(false);
    await repo.create({
      schemaVersion: 1,
      service: 'core-server',
      action: 'authorization.denied',
      outcome: 'denied',
      actor: { kind: 'system', name: 'historical-fixture' },
      target: { type: 'user', id: 'historical-permissions' },
      visibility: { kind: 'global' },
      operationId: randomUUID(),
      occurredAt: new Date(),
      recordedAt: new Date(),
      data: { permission, requestedScopes: [{ kind: 'global' }] },
    });
  }
  await api.login();
  const page = await list({ targetId: 'historical-permissions', limit: 50 });
  expect(page.items.map(({ data }) => data.permission).sort((a, b) => a.localeCompare(b))).toEqual([
    'users:status',
    'users:update',
  ]);
});
