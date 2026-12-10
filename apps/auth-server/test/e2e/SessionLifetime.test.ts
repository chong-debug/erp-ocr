import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi({ accessTokenTtlSec: 3600, sessionAbsoluteTtlSec: 120 });
  await api.start();
  await api.seedUser();
});
afterAll(() => api?.close());

const login = async () => {
  const response = await api.fetch('/api/v1/auth/local/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-password-123' }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { expiresIn: number };
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  return { cookie, expiresIn: body.expiresIn };
};

const refresh = (cookie: string) =>
  api.fetch('/api/v1/auth/refresh', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: '{}',
  });

describe('absolute broker session lifetime', () => {
  it('caps access tokens and does not extend the absolute deadline during refresh', async () => {
    const signedIn = await login();
    expect(signedIn.expiresIn).toBeGreaterThan(0);
    expect(signedIn.expiresIn).toBeLessThanOrEqual(120);

    const session = await api.db.collection('authSessions').findOne({}, { sort: { createdAt: -1 } });
    expect(session).toMatchObject({
      providerId: 'local',
      expiresAt: expect.any(Date),
    });
    const absoluteExpiry = session!.expiresAt;
    const response = await refresh(signedIn.cookie);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { expiresIn: number };
    expect(body.expiresIn).toBeGreaterThan(0);
    expect(body.expiresIn).toBeLessThanOrEqual(120);
    expect((await api.db.collection('authSessions').findOne())?.expiresAt).toEqual(absoluteExpiry);
  });

  it('rejects refresh after the stored session deadline', async () => {
    const { cookie } = await login();
    const session = await api.db.collection('authSessions').findOne({}, { sort: { createdAt: -1 } });
    expect(session?._id).toBeDefined();
    await api.db.collection('authSessions').updateOne({ _id: session!._id }, { $set: { expiresAt: new Date(0) } });
    expect((await refresh(cookie)).status).toBe(401);
  });
});
