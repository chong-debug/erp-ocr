import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

const serviceKey = 'internal-account-test-service-key-32-chars';
let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi({ serviceKey });
  await api.start();
});
afterAll(() => api?.close());

it('creates, reads, updates and deletes accounts through the service-key contract', async () => {
  const input = {
    requestId: '4bdf5539-33a8-43e5-846b-0cb0ea2d443b',
    username: 'managed-account',
    password: 'test-password-123',
  };
  const request = (path: string, init: RequestInit = {}, key = serviceKey) => {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    if (key) headers.set('x-service-key', key);
    return api.fetch(`/api/v1/internal/accounts${path}`, { ...init, headers });
  };

  expect((await request('/local', { method: 'POST', body: JSON.stringify(input) }, '')).status).toBe(401);
  const create = await request('/local', { method: 'POST', body: JSON.stringify(input) });
  expect(create.status).toBe(200);
  const { accountId, operationId } = (await create.json()) as { accountId: string; operationId: string };
  const retry = await request('/local', { method: 'POST', body: JSON.stringify(input) });
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({ accountId, operationId });
  const requestConflict = await request('/local', {
    method: 'POST',
    body: JSON.stringify({ ...input, password: 'changed-password-123' }),
  });
  expect(requestConflict.status).toBe(409);
  expect(await requestConflict.json()).toMatchObject({ code: 'auth.provisioning_request_conflict' });
  const secondCreate = await request('/local', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      requestId: 'c835b2bb-2cb5-4226-855c-b946960cce37',
      username: 'managed-account-two',
    }),
  });
  expect(secondCreate.status).toBe(200);
  const { accountId: secondAccountId } = (await secondCreate.json()) as { accountId: string };

  const login = await api.fetch('/api/v1/auth/local/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: input.username, password: input.password }),
  });
  expect(login.status).toBe(200);

  const get = await request(`/${accountId}`);
  expect(get.status).toBe(200);
  expect(await get.json()).toMatchObject({
    accountId,
    status: 'active',
    username: input.username,
    providers: ['local'],
  });

  expect((await request('/?limit=1', {}, '')).status).toBe(401);
  const firstPage = await request('/?limit=1&offset=0');
  expect(firstPage.status).toBe(200);
  const firstPageResult = (await firstPage.json()) as { items: { accountId: string }[]; total: number };
  expect(firstPageResult.items).toHaveLength(1);
  expect(firstPageResult.total).toBe(2);
  const secondPage = await request('/?limit=1&offset=1');
  expect(secondPage.status).toBe(200);
  const secondPageResult = (await secondPage.json()) as { items: { accountId: string }[]; total: number };
  expect(secondPageResult.items).toHaveLength(1);
  expect(secondPageResult.items[0]?.accountId).not.toBe(firstPageResult.items[0]?.accountId);
  expect(secondPageResult.total).toBe(2);

  const lookup = await request('/lookup', {
    method: 'POST',
    body: JSON.stringify({ accountIds: [accountId, secondAccountId] }),
  });
  expect(lookup.status).toBe(200);
  expect(await lookup.json()).toMatchObject({
    items: [
      { accountId, username: input.username, providers: ['local'] },
      { accountId: secondAccountId, username: 'managed-account-two', providers: ['local'] },
    ],
  });

  const deactivate = await request(`/${accountId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'deactivated' }),
  });
  expect(deactivate.status).toBe(200);
  expect(await deactivate.json()).toMatchObject({ accountId, status: 'deactivated' });
  const sortedAccounts = await request('/?sort=-status');
  expect(sortedAccounts.status).toBe(200);
  expect(((await sortedAccounts.json()) as { items: { accountId: string; status: string }[] }).items[0]).toMatchObject({
    accountId,
    status: 'deactivated',
  });
  expect(await api.db.collection('authSessions').countDocuments({ revokedAt: { $ne: null } })).toBe(1);
  expect(await api.db.collection('refreshTokens').countDocuments({ spentAt: { $ne: null } })).toBe(1);

  const deactivatedList = await request('/?status=deactivated');
  expect(deactivatedList.status).toBe(200);
  expect(await deactivatedList.json()).toMatchObject({
    items: [{ accountId, status: 'deactivated', username: input.username }],
    total: 1,
  });

  const activate = await request(`/${accountId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'active' }),
  });
  expect(activate.status).toBe(200);
  expect(await activate.json()).toMatchObject({ accountId, status: 'active' });

  expect((await request(`/${accountId}`, {}, '')).status).toBe(401);
  const remove = await request(`/${accountId}`, { method: 'DELETE' });
  expect(remove.status).toBe(204);
  expect(await api.db.collection('authAccounts').countDocuments()).toBe(1);
  expect(await api.db.collection('authIdentities').countDocuments()).toBe(1);
  expect(await api.db.collection('localCredentials').countDocuments()).toBe(1);
  expect((await request(`/${accountId}`)).status).toBe(404);
  expect((await request(`/${accountId}`, { method: 'DELETE' })).status).toBe(204);
  expect(
    (
      await request(`/${accountId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'active' }),
      })
    ).status,
  ).toBe(404);
  const missingLookup = await request('/lookup', {
    method: 'POST',
    body: JSON.stringify({ accountIds: [accountId] }),
  });
  expect(missingLookup.status).toBe(200);
  expect(await missingLookup.json()).toEqual({ items: [] });
  expect((await request(`/${secondAccountId}`, { method: 'DELETE' })).status).toBe(204);
  expect(await api.db.collection('authAccounts').countDocuments()).toBe(0);
  expect(await api.db.collection('authIdentities').countDocuments()).toBe(0);
  expect(await api.db.collection('localCredentials').countDocuments()).toBe(0);
});
