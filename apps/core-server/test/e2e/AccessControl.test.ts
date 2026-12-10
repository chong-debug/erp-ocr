import { notFound } from '@erp-ocr/http';
import { Controller, KoaDI } from '@jig-software/koa-di';
import { container } from '@jig-software/mini-di';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { assertPermission, requirePrincipal } from '../../src/auth/accessControl';
import { scopeFilter, withScope } from '../../src/auth/rbac';
import { prepareTestApi, type TestApi } from './testApi';

const Resource = z.object({ _id: objectId(), value: z.string() });
const StoredResource = z.object({
  _id: objectId(),
  _authScopes: z.array(z.object({ resourceType: z.string(), resourceId: z.string() })),
  value: z.string(),
});
const ResourceUpdate = z.object({ _id: objectId(), value: z.string() });
const contract = buildContract((c) =>
  c.endpoints({
    list: (e) =>
      e
        .method('GET')
        .path('/fixture/resources')
        .parse((p) => p.success.object(200, z.array(Resource))),
    update: (e) =>
      e
        .method('POST')
        .path('/fixture/resources')
        .prepare((p) => p.body.json(ResourceUpdate).annotate<[body: A]>())
        .parse((p) => p.success.object(200, ResourceUpdate)),
  }),
);
let api: TestApi;
const a = new ObjectId();
const b = new ObjectId();
class FixtureController extends Controller {
  constructor() {
    super();
    this.implement(contract, (r) =>
      r.handlers({
        list: (ctx) =>
          api.db
            .collection<z.infer<typeof StoredResource>>('resources')
            .find(withScope({}, scopeFilter(requirePrincipal(ctx), 'settings:read', 'fixture')), {
              projection: { _authScopes: 0 },
            })
            .toArray(),
        update: async (body, ctx) => {
          const resource = await api.db
            .collection<z.infer<typeof StoredResource>>('resources')
            .findOne({ _id: body._id });
          if (!resource) throw notFound('resource', body._id.toHexString());
          assertPermission(
            ctx,
            'settings:update',
            [{ kind: 'resource', resourceType: 'fixture', resourceId: resource._id.toHexString() }],
            { type: 'fixture', id: resource._id.toHexString() },
          );
          await api.db
            .collection<z.infer<typeof StoredResource>>('resources')
            .updateOne({ _id: resource._id }, { $set: { value: body.value } });
          return body;
        },
      }),
    );
  }
}
beforeAll(async () => {
  api = await prepareTestApi();
  await container.create(KoaDI.controller(FixtureController));
  await api.start();
  await api.db.collection<z.infer<typeof StoredResource>>('resources').insertMany([
    { _id: a, _authScopes: [{ resourceType: 'fixture', resourceId: a.toHexString() }], value: 'A' },
    { _id: b, _authScopes: [{ resourceType: 'fixture', resourceId: b.toHexString() }], value: 'B' },
  ]);
  await api.seedUser([
    { role: 'viewer', scope: { kind: 'resource', resourceType: 'fixture', resourceId: b.toHexString() } },
    { role: 'admin', scope: { kind: 'resource', resourceType: 'fixture', resourceId: a.toHexString() } },
  ]);
  await api.login();
});
afterAll(() => api?.close());
describe('resource-scoped role assignments', () => {
  it('unions readable scopes, keeps write grants tied to their scope, and denies global settings', async () => {
    const rows = (await (await api.fetch('/api/v1/fixture/resources')).json()) as {
      value: string;
      _authScopes?: unknown;
    }[];
    expect(rows.map((row) => row.value).sort()).toEqual(['A', 'B']);
    expect(rows.every((row) => !('_authScopes' in row))).toBe(true);
    const update = (id: ObjectId) =>
      api.fetch('/api/v1/fixture/resources', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _id: id.toHexString(), value: 'updated' }),
      });
    expect((await update(a)).status).toBe(200);
    expect((await update(b)).status).toBe(403);
    expect((await api.db.collection<z.infer<typeof StoredResource>>('resources').findOne({ _id: b }))?.value).toBe('B');
    expect((await api.fetch('/api/v1/runtime-settings')).status).toBe(403);
  });
  it('filters list queries to the granted resources and returns no rows for empty grants', async () => {
    await api.seedUser(
      [{ role: 'viewer', scope: { kind: 'resource', resourceType: 'fixture', resourceId: a.toHexString() } }],
      'one-scope',
    );
    await api.login('one-scope');
    expect(await (await api.fetch('/api/v1/fixture/resources')).json()).toHaveLength(1);
    await api.seedUser([], 'no-scopes');
    await api.login('no-scopes');
    expect(await (await api.fetch('/api/v1/fixture/resources')).json()).toEqual([]);
  });
});
