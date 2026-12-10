import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  await api.seedUser();
});
afterAll(() => api?.close());
it('rejects retired generic routes without creating sessions', async () => {
  const post = (path: string, body: unknown) =>
    api.fetch(`/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  expect((await post('login', { username: 'admin', password: 'test-password-123' })).status).toBe(404);
  expect((await post('complete/1', {})).status).toBe(404);
  expect(await api.db.collection('authSessions').countDocuments()).toBe(0);
});

it('disables internal account creation when no service key is configured', async () => {
  const response = await api.fetch('/api/v1/internal/accounts/local', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-service-key': 'arbitrary-key' },
    body: JSON.stringify({
      requestId: 'e2dbfdf2-263e-4977-87ce-94e4bad0b5cd',
      username: 'blocked',
      password: 'test-password-123',
    }),
  });
  expect(response.status).toBe(401);
  expect(await api.db.collection('authAccounts').countDocuments()).toBe(1);
});
