import { CoreApiError } from '@erp-ocr/contract/core';
import { ApiError } from '@erp-ocr/contract/shared';
import { conflict } from '@erp-ocr/http';
import { Controller, KoaDI } from '@jig-software/koa-di';
import { container } from '@jig-software/mini-di';
import { A, buildContract } from '@jig-software/trest-core';
import { ServerHttpException } from '@jig-software/trest-koa-server';
import { objectId } from '@jig-software/zod-bson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { prepareTestApi, type TestApi } from './testApi';

const Echo = z.object({ id: objectId(), at: z.date(), enabled: z.boolean() });
const fixtureContract = buildContract((c) =>
  c.endpoints({
    echo: (e) =>
      e
        .method('POST')
        .path('/fixture/echo')
        .prepare((p) => p.body.json(Echo).annotate<[body: A]>())
        .parse((p) => p.success.object(200, Echo).error.object(400, ApiError)),
    ip: (e) =>
      e
        .method('GET')
        .path('/fixture/ip')
        .parse((p) => p.success.object(200, z.object({ ip: z.string() }))),
    conflict: (e) =>
      e
        .method('GET')
        .path('/fixture/conflict')
        .parse((p) => p.success.object(200, z.object({})).error.object(409, ApiError)),
    coded: (e) =>
      e
        .method('GET')
        .path('/fixture/coded')
        .parse((p) => p.success.object(200, z.object({})).error.object(409, CoreApiError)),
    failure: (e) =>
      e
        .method('GET')
        .path('/fixture/failure')
        .parse((p) => p.success.object(200, z.object({})).error.object(500, ApiError)),
  }),
);

/** Test-only routes: nothing in this contract is registered by the production app. */
class FixtureController extends Controller {
  constructor() {
    super();
    this.implement(fixtureContract, (r) =>
      r.handlers({
        echo: (body) => body,
        ip: (ctx) => ({ ip: ctx.ip }),
        conflict: () => {
          throw conflict('Fixture already exists.');
        },
        coded: () => {
          throw new ServerHttpException<Record<number, CoreApiError>>(
            409,
            {
              message: 'A local account with this username already exists.',
              code: 'core.username_already_exists',
            },
            { silent: true },
          );
        },
        failure: () => {
          throw new Error('Internal fixture detail must stay out of the response.');
        },
      }),
    );
  }
}

let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi({ trustedProxyCount: 1 });
  await container.create(KoaDI.controller(FixtureController));
  await api.start();
  await api.seedUser();
  await api.login();
});
afterAll(() => api?.close());

describe('shared HTTP behavior', () => {
  it('answers unknown paths with the generic JSON envelope', async () => {
    const response = await api.fetch('/api/v1/missing');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: 'Cannot GET /api/v1/missing.' });
  });

  it('normalizes method failures on root aliases', async () => {
    const response = await api.fetch('/healthz', { method: 'POST' });
    expect(response.status).toBe(405);
    expect(await response.json()).toEqual({ message: 'Method Not Allowed' });
  });

  it('echoes sane correlation IDs and generates missing or oversized ones', async () => {
    const response = await api.fetch('/healthz?from=test', { headers: { 'x-correlation-id': 'fixture-request' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-correlation-id')).toBe('fixture-request');
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    expect((await api.fetch('/healthz')).headers.get('x-correlation-id')).toMatch(uuid);
    const long = await api.fetch('/api/v1/healthz', { headers: { 'x-correlation-id': 'x'.repeat(201) } });
    expect(long.headers.get('x-correlation-id')).toMatch(uuid);
  });

  it('uses the configured trusted proxy count instead of the leftmost forwarded IP', async () => {
    const response = await api.fetch('/api/v1/fixture/ip', {
      headers: { 'x-forwarded-for': '203.0.113.10, 203.0.113.20' },
    });
    expect(await response.json()).toEqual({ ip: '203.0.113.20' });
  });

  it('uses trest JSON conversion for ObjectIds, dates and booleans', async () => {
    const body = { id: '000000000000000000000001', at: '2026-11-01T00:00:00.000Z', enabled: true };
    const response = await api.fetch('/api/v1/fixture/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(body);
  });

  it('normalizes malformed JSON from the body parser', async () => {
    const response = await api.fetch('/api/v1/fixture/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{broken',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).not.toHaveProperty('code');
  });

  it('preserves expected HTTP exception bodies', async () => {
    const response = await api.fetch('/api/v1/fixture/conflict');
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: 'Fixture already exists.' });
  });

  it('preserves service-owned codes and typed details through normalization', async () => {
    const response = await api.fetch('/api/v1/fixture/coded');
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      message: 'A local account with this username already exists.',
      code: 'core.username_already_exists',
    });
  });

  it('hides unexpected exception details while retaining a correlation ID', async () => {
    const response = await api.fetch('/api/v1/fixture/failure');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: 'Internal server error.' });
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
  });
});
