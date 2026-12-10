import { randomUUID } from 'node:crypto';

import { auditContr, type AuditListQuery } from '@erp-ocr/contract/core';
import { AuditEventRepository } from '@erp-ocr/db/core';
import type { AuditEvent, UserRolesChangedAuditEvent, RoleAssignment, User } from '@erp-ocr/schema';
import { container } from '@jig-software/mini-di';
import { TRestClient } from '@jig-software/trest-client';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
let admin: User;
let target: User;
const siteA = { kind: 'resource', resourceType: 'site', resourceId: 'A' } as const;
const siteB = { ...siteA, resourceId: 'B' };
beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  admin = await api.seedUser();
  target = await api.seedUser([], 'target');
  await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'viewer');
  await api.seedUser([{ role: 'admin', scope: siteA }], 'scoped');
});
afterAll(() => api?.close());

const auditClient = () => {
  const address = api.app.koaApp.server.address() as { port: number };
  return new TRestClient(auditContr, `http://127.0.0.1:${address.port}/api/v1`).use(async (ctx, next) => {
    ctx.request.headers = { ...ctx.request.headers, authorization: `Bearer ${api.token}` };
    await next();
  });
};

const listAudit = async (query: AuditListQuery) => {
  const [error, page] = await auditClient().actions.listBusinessAudit.createDispatcher().dispatch(query);
  expect(error).toBeFalsy();
  return page!;
};

const update = (roleAssignments: RoleAssignment[]) =>
  api.fetch(`/api/v1/users/${target._id.toHexString()}/role-assignments`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'audit-request' },
    body: JSON.stringify({ roleAssignments }),
  });

it('commits selected role changes with trusted identity and ignores equivalent assignments', async () => {
  await api.login();
  const roles: RoleAssignment[] = [
    { role: 'viewer', scope: siteA },
    { role: 'viewer', scope: siteB },
  ];
  expect((await update(roles)).status).toBe(200);
  const rows = await api.db
    .collection<UserRolesChangedAuditEvent>('auditEvents')
    .find({ action: 'user.roles_changed' })
    .toArray();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    schemaVersion: 1,
    service: 'core-server',
    action: 'user.roles_changed',
    outcome: 'succeeded',
    actor: { kind: 'principal', issuer: admin.authIssuer, subject: admin.authSubject, userId: admin._id },
    target: { type: 'user', id: target._id.toHexString() },
    visibility: { kind: 'global' },
    correlationId: 'audit-request',
    operationId: expect.any(String),
    occurredAt: expect.any(Date),
    recordedAt: expect.any(Date),
    data: { before: { roleAssignments: [] }, after: { roleAssignments: roles } },
  });
  expect(Object.keys(rows[0]!.data.after)).toEqual(['roleAssignments']);
  const before = await api.db.collection('users').findOne({ _id: target._id });
  expect((await update([...roles].reverse())).status).toBe(200);
  expect((await update(roles)).status).toBe(200);
  expect(await api.db.collection('auditEvents').countDocuments()).toBe(1);
  expect((await api.db.collection('users').findOne({ _id: target._id }))!.updatedAt).toEqual(before!.updatedAt);
});

it('rolls the profile change back if the audit insertion fails', async () => {
  await api.login();
  const before = await api.db.collection('users').findOne({ _id: target._id });
  const count = await api.db.collection('auditEvents').countDocuments();
  await api.db.command({ collMod: 'auditEvents', validator: { $jsonSchema: { required: ['testBlockedField'] } } });
  try {
    expect((await update([])).status).toBe(500);
    expect(await api.db.collection('users').findOne({ _id: target._id })).toEqual(before);
    expect(await api.db.collection('auditEvents').countDocuments()).toBe(count);
  } finally {
    await api.db.command({ collMod: 'auditEvents', validator: {} });
  }
});

it('does not audit rejected role changes', async () => {
  await api.login();
  const count = await api.db.collection('auditEvents').countDocuments();
  const response = await api.fetch(`/api/v1/users/${admin._id.toHexString()}/role-assignments`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roleAssignments: [] }),
  });
  expect(response.status).toBe(409);
  expect(await api.db.collection('auditEvents').countDocuments()).toBe(count);
});

it('enforces audit permission and scope even with caller filters and cursors', async () => {
  const recordedAt = new Date('2026-01-01T00:00:00.000Z');
  const repo = await container.resolve(AuditEventRepository);
  for (const visibility of [siteA, siteB, { kind: 'global' } as const]) {
    await repo.create({
      _id: new ObjectId(),
      schemaVersion: 1,
      occurredAt: recordedAt,
      recordedAt,
      service: 'core-server',
      action: 'user.roles_changed',
      outcome: 'succeeded',
      actor: { kind: 'system', name: 'fixture' },
      target: { type: 'user', id: 'fixture' },
      visibility,
      operationId: randomUUID(),
      data: { before: { roleAssignments: [] }, after: { roleAssignments: [] } },
    });
  }
  api.token = undefined;
  expect((await api.fetch('/api/v1/audit/business')).status).toBe(401);
  await api.login('viewer');
  expect((await api.fetch('/api/v1/audit/business')).status).toBe(403);
  await api.login('scoped');
  const response = await api.fetch('/api/v1/audit/business?targetId=fixture');
  expect(response.status).toBe(200);
  const page = (await response.json()) as { items: AuditEvent[]; nextCursor: unknown };
  expect(page.items).toHaveLength(1);
  expect(page.items[0]!.visibility).toEqual(siteA);
  expect(page.nextCursor).toBeNull();
  expect(await (await api.fetch(`/api/v1/audit/business?targetId=${target._id.toHexString()}`)).json()).toMatchObject({
    items: [],
  });
  await api.login();
  const first = await listAudit({ targetId: 'fixture', limit: 1 });
  expect(first.nextCursor!.recordedAt).toBeInstanceOf(Date);
  expect(first.nextCursor!._id.toHexString()).toBe(first.items[0]!._id.toHexString());
  const second = await listAudit({ targetId: 'fixture', limit: 1, cursor: first.nextCursor! });
  const third = await listAudit({ targetId: 'fixture', limit: 1, cursor: second.nextCursor! });
  expect(new Set([...first.items, ...second.items, ...third.items].map((event) => event._id.toHexString())).size).toBe(
    3,
  );
  expect(third.nextCursor).toBeNull();
  await api.login('scoped');
  const scopedPage = await listAudit({ targetId: 'fixture', limit: 50, cursor: first.nextCursor! });
  expect(scopedPage.items).toHaveLength(1);
  expect(scopedPage.items[0]!.visibility).toEqual(siteA);
});

it('filters events and returns typed dates and identifiers through the response schema', async () => {
  await api.login();
  const params = new URLSearchParams({
    actorIssuer: admin.authIssuer,
    actorSubject: admin.authSubject,
    targetType: 'user',
    targetId: target._id.toHexString(),
    action: 'user.roles_changed',
    outcome: 'succeeded',
    from: '2026-01-01T00:00:00.000Z',
    to: '2099-01-01T00:00:00.000Z',
  });
  const response = await api.fetch(`/api/v1/audit/business?${params.toString()}`);
  expect(response.status).toBe(200);
  const raw = (await response.json()) as { items: { _id: string; actor: unknown }[] };
  expect(raw.items).toHaveLength(1);
  expect(raw.items[0]!.actor).toMatchObject({ subject: admin.authSubject });
  expect(await (await api.fetch('/api/v1/audit/business?outcome=failed')).json()).toMatchObject({ items: [] });
  const page = await listAudit({
    limit: 50,
    targetId: target._id.toHexString(),
    from: new Date('2026-01-01'),
    action: 'user.roles_changed',
  });
  expect(page.items[0]!._id.toHexString()).toBe(raw.items[0]!._id);
  expect(page.items[0]!.recordedAt).toBeInstanceOf(Date);
  expect(await listAudit({ limit: 50, from: new Date('2099-01-01'), to: new Date('2026-01-01') })).toEqual({
    items: [],
    nextCursor: null,
  });
});

it('counts all filtered matches independently of pagination and enforces the same audit visibility', async () => {
  const endpoint = '/api/v1/audit/business/-/count';
  api.token = undefined;
  expect((await api.fetch(endpoint)).status).toBe(401);
  await api.login('viewer');
  expect((await api.fetch(endpoint)).status).toBe(403);
  const repo = await container.resolve(AuditEventRepository);
  const recordedAt = new Date('2026-02-01T00:00:00.000Z');
  for (const visibility of [siteA, siteB, { kind: 'global' } as const]) {
    await repo.create({
      schemaVersion: 1,
      occurredAt: recordedAt,
      recordedAt,
      service: 'core-server',
      action: 'user.roles_changed',
      outcome: 'succeeded',
      actor: { kind: 'principal', issuer: admin.authIssuer, subject: admin.authSubject, userId: admin._id },
      target: { type: 'user', id: 'count-fixture' },
      visibility,
      operationId: randomUUID(),
      data: { before: { roleAssignments: [] }, after: { roleAssignments: [] } },
    });
  }
  const filters = {
    targetId: 'count-fixture',
    targetType: 'user',
    action: 'user.roles_changed',
    outcome: 'succeeded' as const,
    from: recordedAt,
    to: recordedAt,
    actorIssuer: admin.authIssuer,
    actorSubject: admin.authSubject,
  };
  await api.login('scoped');
  const [scopedError, scopedCount] = await auditClient()
    .actions.countBusinessAudit.createDispatcher()
    .dispatch(filters);
  expect(scopedError).toBeFalsy();
  expect(scopedCount).toBe(1);
  expect((await listAudit({ ...filters, limit: 1 })).items).toHaveLength(1);
  await api.login();
  const [error, count] = await auditClient().actions.countBusinessAudit.createDispatcher().dispatch(filters);
  expect(error).toBeFalsy();
  expect(count).toBe(3);
  const first = await listAudit({ ...filters, limit: 1 });
  expect(first.items).toHaveLength(1);
  expect(first.nextCursor).not.toBeNull();
  expect((await listAudit({ ...filters, limit: 1, cursor: first.nextCursor! })).items).toHaveLength(1);
  expect(await (await api.fetch(`${endpoint}?targetId=missing`)).json()).toBe(0);
  const [emptyError, emptyCount] = await auditClient()
    .actions.countBusinessAudit.createDispatcher()
    .dispatch({
      ...filters,
      from: new Date('2099-01-01'),
      to: new Date('2026-01-01'),
    });
  expect(emptyError).toBeFalsy();
  expect(emptyCount).toBe(0);
});
