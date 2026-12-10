import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;

beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
});

afterAll(() => api?.close());

describe('system probes', () => {
  it.each(['/healthz', '/api/v1/healthz'])('serves %s with build metadata and an ISO timestamp', async (path) => {
    const response = await api.fetch(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'UP',
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      version: process.env.APP_VERSION ?? 'dev',
      commit: process.env.GIT_COMMIT ?? 'unknown',
    });
  });

  it.each(['/readyz', '/api/v1/readyz'])('serves %s against the real database', async (path) => {
    const response = await api.fetch(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', mongo: 'up' });
  });

  it('keeps liveness working while readiness reports a lost Mongo client', async () => {
    await api.mongoClient.close();
    for (const prefix of ['', '/api/v1']) {
      const ready = await api.fetch(`${prefix}/readyz`);
      expect(ready.status).toBe(503);
      expect(await ready.json()).toEqual({ status: 'degraded', mongo: 'down' });
      expect((await api.fetch(`${prefix}/healthz`)).status).toBe(200);
    }
  });
});
