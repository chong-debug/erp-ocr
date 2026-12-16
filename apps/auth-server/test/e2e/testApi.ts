import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BrokerAuthenticatedResponse } from '@erp-ocr/contract/auth';
import { AuthAccountRepository, AuthIdentityRepository, LocalCredentialRepository } from '@erp-ocr/db/auth';
import { container, Provider, ProviderLike } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { ObjectId } from 'bson';
import { MongoClient } from 'mongodb';

import { App } from '../../src/App';
import { hashPassword } from '../../src/auth/password';
import { AppConfig, AppConfigSchema } from '../../src/config';
import { createApp } from '../../src/setup';
import { stopApp } from '../../src/shutdown';

export const MONGO_URL = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27128/?directConnection=true';

export interface TestApi {
  app: App;
  config: AppConfig;
  db: ReturnType<MongoClient['db']>;
  mongoClient: MongoClient;
  start(): Promise<void>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  close(): Promise<void>;
  token?: string;
  seedUser(username?: string): Promise<ObjectId>;
  login(username?: string, password?: string): Promise<string>;
}

/** One app per Vitest file/module graph, with its own database and independent cleanup connection. */
export async function prepareTestApi(
  overrides: Partial<AppConfig> = {},
  providers: readonly ProviderLike[] = [],
): Promise<TestApi> {
  const temporary = await mkdtemp(join(tmpdir(), 'template-auth-test-'));
  const config = AppConfigSchema.parse({
    keyDirname: temporary,
    refreshCookieSecure: false,
    port: 0,
    databaseURL: MONGO_URL,
    databaseName: `template-api-test-${randomUUID()}`,
    mongoTimeoutMS: 1000,
    printLogLevel: 'error',
    ...overrides,
  });
  const cleanupClient = new MongoClient(MONGO_URL);
  const db = cleanupClient.db(config.databaseName);
  const app = await createApp({ config: Provider.value(AppConfig, config), providers });
  const mongoClient = await container.resolve<MongoClient>(MONGO_CLIENT());
  const api: TestApi = {
    app,
    config,
    db,
    mongoClient,
    async start() {
      await app.start();
      if (app.status !== 'ready') throw app.error ?? new Error(`Unexpected app status: ${app.status}`);
      if (!app.koaApp.server.listening) await once(app.koaApp.server, 'listening');
    },
    async seedUser(username = 'admin') {
      const accountId = new ObjectId();
      await (await container.resolve(AuthAccountRepository)).create({ _id: accountId, status: 'active' });
      await (
        await container.resolve(AuthIdentityRepository)
      ).create({
        provider: 'local',
        subject: username,
        accountId,
      });
      await (
        await container.resolve(LocalCredentialRepository)
      ).create({
        accountId,
        username,
        passwordHash: await hashPassword('test-password-123'),
      });
      return accountId;
    },
    async login(username = 'admin', password = 'test-password-123') {
      const response = await this.fetch('/api/v1/auth/local/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (response.status !== 200) throw new Error(`Login failed: ${response.status}`);
      this.token = ((await response.json()) as BrokerAuthenticatedResponse).accessToken;
      return response.headers.get('set-cookie')!.split(';')[0]!;
    },
    fetch(path, init) {
      const address = app.koaApp.server.address() as AddressInfo;
      const headers = new Headers(init?.headers);
      if (this.token && !headers.has('authorization')) headers.set('authorization', `Bearer ${this.token}`);
      return fetch(`http://127.0.0.1:${address.port}${path}`, { signal: AbortSignal.timeout(5000), ...init, headers });
    },
    async close() {
      try {
        await stopApp(app);
        await db.dropDatabase();
      } finally {
        await cleanupClient.close();
        await rm(temporary, { recursive: true, force: true });
      }
    },
  };
  return api;
}
