import { ACCESS_TOKEN_COOKIE_KEY } from '@erp-ocr/contract/auth';
import type { TokenResponse } from '@erp-ocr/contract/auth';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi({
    apiPrefix: '/custom/v2',
    refreshCookieSecure: true,
    accessTokenTtlSec: 60,
    sessionAbsoluteTtlSec: 300,
  });
  await api.start();
  await api.seedUser();
});
afterAll(() => api?.close());

it('sets host-only Secure cookies with separate API paths and access-token lifetime', async () => {
  const response = await api.fetch('/custom/v2/auth/local/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-password-123' }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as TokenResponse;
  const cookies = response.headers.getSetCookie();
  expect(cookies).toHaveLength(2);
  for (const value of cookies) {
    expect(value).toMatch(/; secure/i);
    expect(value).toMatch(/; httponly/i);
    expect(value).toMatch(/; samesite=strict/i);
    expect(value).not.toMatch(/; domain=/i);
  }
  const access = cookies.find((value) => value.startsWith(`${ACCESS_TOKEN_COOKIE_KEY}=`))!;
  const refresh = cookies.find((value) => value.startsWith('refresh='))!;
  expect(access.split(';')[0]).toBe(`${ACCESS_TOKEN_COOKIE_KEY}=${body.accessToken}`);
  expect(access).toMatch(/; path=\/custom\/v2;/i);
  expect(refresh).toMatch(/; path=\/custom\/v2\/auth;/i);
  const expiration = (value: string) => new Date(/; expires=([^;]+)/i.exec(value)![1]!).getTime();
  expect(Math.abs(expiration(access) - decodeJwt(body.accessToken).exp! * 1000)).toBeLessThanOrEqual(1000);
  expect(expiration(refresh) - expiration(access)).toBeGreaterThan(200_000);
});
