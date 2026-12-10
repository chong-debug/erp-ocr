import { randomUUID } from 'node:crypto';

import { container } from '@jig-software/mini-di';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfig } from '../../src/config';
import { prepareTestApi, type TestApi } from './testApi';

const databaseName = `template-runtime-settings-${randomUUID()}`;
let api: TestApi;
let secondApi: TestApi;

beforeAll(async () => {
  api = await prepareTestApi({ databaseName });
  await api.start();
  await api.seedUser();
  await api.login();
});

afterAll(async () => {
  await secondApi?.close();
  await api?.close();
});

describe('runtime settings', () => {
  it('seeds config defaults on startup and preserves persisted settings across instances', async () => {
    const path = '/api/v1/runtime-settings';

    const initial = await api.fetch(path);
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({});
    expect(await api.db.collection('runtimeSettings').countDocuments()).toBe(1);
    expect(await api.db.collection('runtimeSettings').findOne()).toMatchObject({
      _id: 'runtime',
      settings: {},
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });

    const updated = await api.fetch(path, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({});
    const updatedAt = (await api.db.collection('runtimeSettings').findOne())?.updatedAt;
    expect(updatedAt).toBeInstanceOf(Date);

    const config = await container.resolve(AppConfig);
    secondApi = await prepareTestApi({ databaseName, authIssuer: config.authIssuer });
    await secondApi.start();
    secondApi.token = api.token;
    const persisted = await secondApi.fetch(path);
    expect(persisted.status).toBe(200);
    expect(await persisted.json()).toEqual({});
    expect((await api.db.collection('runtimeSettings').findOne())?.updatedAt).toEqual(updatedAt);
  });

  it('denies settings updates without a global write grant and preserves stored settings', async () => {
    await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'viewer');
    await api.login('viewer');
    const before = await api.db.collection('runtimeSettings').findOne();
    const response = await api.fetch('/api/v1/runtime-settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(403);
    expect(await api.db.collection('runtimeSettings').findOne()).toEqual(before);
    expect((await api.fetch('/api/v1/runtime-settings')).status).toBe(200);
    await api.login();
  });
});
