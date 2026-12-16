import { ACCESS_TOKEN_COOKIE_KEY } from '@erp-ocr/contract/auth';
import type { BrokerAuthenticatedResponse, TokenResponse } from '@erp-ocr/contract/auth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const post = (path: string, body: unknown = {}, cookie?: string) =>
  api.fetch(`/api/v1/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const expectClearedCookies = (response: Response) => {
  const values = response.headers.getSetCookie();
  for (const name of ['refresh', ACCESS_TOKEN_COOKIE_KEY]) {
    const value = values.find((entry) => entry.startsWith(`${name}=`))!;
    expect(value.split(';')[0]).toBe(`${name}=`);
    expect(new Date(/; expires=([^;]+)/i.exec(value)![1]!).getTime()).toBeLessThan(Date.now());
  }
};
beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  await api.seedUser();
});
afterAll(() => api?.close());

describe('auth broker endpoints', () => {
  it('serves probes and public signing keys', async () => {
    expect((await api.fetch('/healthz')).status).toBe(200);
    const response = await api.fetch('/.well-known/jwks.json');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ keys: [{ kid: 'main', use: 'sig', alg: 'RS256' }] });
  });

  it('authenticates local credentials and sets an HttpOnly refresh cookie', async () => {
    const response = await post('local/login', { username: 'admin', password: 'test-password-123' });
    expect(response.status).toBe(200);
    const body = (await response.json()) as BrokerAuthenticatedResponse;
    expect(body).toMatchObject({ kind: 'authenticated', tokenType: 'Bearer', expiresIn: 900 });
    expect(JSON.stringify(body)).not.toContain('passwordHash');
    expect(response.headers.get('set-cookie')).toContain('httponly');
    expect(
      response.headers
        .getSetCookie()
        .find((value) => value.startsWith(`${ACCESS_TOKEN_COOKIE_KEY}=`))
        ?.split(';')[0],
    ).toBe(`${ACCESS_TOKEN_COOKIE_KEY}=${body.accessToken}`);
  });

  it.each([
    { username: 'missing-account', password: 'test-password-123' },
    { username: 'admin', password: 'wrong-password-123' },
  ])('rejects invalid credentials for $username without creating a session', async (credentials) => {
    const before = await api.db.collection('authSessions').countDocuments();
    const response = await post('local/login', credentials);
    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(await response.json()).toMatchObject({ code: 'auth.invalid_credentials' });
    expect(await api.db.collection('authSessions').countDocuments()).toBe(before);
  });

  it('rotates refresh tokens and revokes the session on spent-token replay', async () => {
    const login = await post('local/login', { username: 'admin', password: 'test-password-123' });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const refresh = await post('refresh', {}, cookie);
    expect(refresh.status).toBe(200);
    const body = (await refresh.json()) as TokenResponse;
    expect(body.accessToken).toBeTruthy();
    expect(
      refresh.headers
        .getSetCookie()
        .find((value) => value.startsWith(`${ACCESS_TOKEN_COOKIE_KEY}=`))
        ?.split(';')[0],
    ).toBe(`${ACCESS_TOKEN_COOKIE_KEY}=${body.accessToken}`);
    const rotatedCookie = refresh.headers.get('set-cookie')!.split(';')[0]!;
    expect(rotatedCookie).not.toBe(cookie);
    const rejected = await post('refresh', {}, cookie);
    expect(rejected.status).toBe(401);
    expect(await rejected.json()).toMatchObject({ code: 'auth.session_expired' });
    expectClearedCookies(rejected);
    expect((await post('refresh', {}, rotatedCookie)).status).toBe(401);
  });

  it('revokes refresh access at logout and allows repeated logout', async () => {
    const login = await post('local/login', { username: 'admin', password: 'test-password-123' });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const logout = await post('logout', {}, cookie);
    expect(logout.status).toBe(204);
    expectClearedCookies(logout);
    const rejected = await post('refresh', {}, cookie);
    expect(rejected.status).toBe(401);
    expectClearedCookies(rejected);
    expect((await post('logout', {}, cookie)).status).toBe(204);
  });
});

it('clears both cookies when refreshing without a refresh credential', async () => {
  const response = await post('refresh');
  expect(response.status).toBe(401);
  expectClearedCookies(response);
});
