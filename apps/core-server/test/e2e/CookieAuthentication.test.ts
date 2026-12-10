import { ACCESS_TOKEN_COOKIE_KEY } from '@erp-ocr/contract/auth';
import type { User } from '@erp-ocr/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const cookie = (name = 'admin') => `${ACCESS_TOKEN_COOKIE_KEY}=test-test-${name}`;
beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  await api.seedUser();
  await api.seedUser([], 'no-grants');
  await api.seedUser([], 'deactivated');
  await api.db.collection('users').updateOne({ name: 'deactivated' }, { $set: { status: 'deactivated' } });
});
afterAll(() => api?.close());

describe('access cookie authentication', () => {
  it.each(['GET', 'HEAD'])('authenticates a %s request without an Authorization header', async (method) => {
    const response = await api.fetch('/api/v1/auth/me', { method, headers: { cookie: cookie() } });
    expect(response.status).toBe(200);
    if (method === 'HEAD') expect(await response.text()).toBe('');
    else expect(await response.json()).toMatchObject({ name: 'admin' });
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('rejects cookie-only %s requests', async (method) => {
    expect((await api.fetch('/api/v1/runtime-settings', { method, headers: { cookie: cookie() } })).status).toBe(401);
  });

  it.each(['', 'Basic credential', 'Bearer invalid', 'Bearer'])(
    'rejects header %j without cookie fallback',
    async (authorization) => {
      const response = await api.fetch('/api/v1/auth/me', { headers: { cookie: cookie(), authorization } });
      expect(response.status).toBe(401);
    },
  );

  it('uses the Bearer identity when the cookie belongs to a different user', async () => {
    const response = await api.fetch('/api/v1/auth/me', {
      headers: { cookie: cookie(), authorization: 'Bearer test-test-no-grants' },
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as User).name).toBe('no-grants');
  });

  it('continues to allow Bearer-authenticated writes with an access cookie', async () => {
    const response = await api.fetch('/api/v1/runtime-settings', {
      method: 'PATCH',
      headers: {
        cookie: cookie('no-grants'),
        authorization: 'Bearer test-test-admin',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(200);
  });

  it('applies current permissions and account status to cookie authentication', async () => {
    expect((await api.fetch('/api/v1/runtime-settings', { headers: { cookie: cookie('no-grants') } })).status).toBe(
      403,
    );
    expect((await api.fetch('/api/v1/auth/me', { headers: { cookie: cookie('deactivated') } })).status).toBe(401);
    expect(
      (await api.fetch('/api/v1/auth/me', { headers: { cookie: `${ACCESS_TOKEN_COOKIE_KEY}=invalid` } })).status,
    ).toBe(401);
    expect((await api.fetch('/api/v1/auth/me', { headers: { cookie: 'refresh=test-test-admin' } })).status).toBe(401);
  });
});
