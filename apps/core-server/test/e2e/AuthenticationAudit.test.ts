import { afterAll, beforeAll, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
beforeAll(async () => {
  api = await prepareTestApi({
    authServiceURL: 'http://127.0.0.1:1/api/v1',
    serviceKey: 'security-audit-test-service-key-32-chars',
  });
  await api.start();
  await api.seedUser();
  await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'viewer');
  await api.seedUser([{ role: 'admin', scope: { kind: 'resource', resourceType: 'site', resourceId: 'A' } }], 'scoped');
});
afterAll(() => api?.close());

it('requires global audit access on list and count and normalizes upstream failure', async () => {
  for (const endpoint of ['/api/v1/audit/authentication', '/api/v1/audit/authentication/-/count']) {
    api.token = undefined;
    expect((await api.fetch(endpoint)).status).toBe(401);
    for (const user of ['viewer', 'scoped']) {
      await api.login(user);
      expect((await api.fetch(`${endpoint}?targetId=arbitrary`)).status).toBe(403);
    }
    await api.login();
    const response = await api.fetch(endpoint);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ message: 'Authentication audit history is unavailable.' });
  }
});
