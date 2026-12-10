import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';

import { UserRepository } from '@erp-ocr/db/core';
import type { RoleAssignment } from '@erp-ocr/schema';
import { container, Provider, ProviderLike } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { ObjectId } from 'bson';
import { MongoClient } from 'mongodb';

import { App } from '../../src/App';
import { AppConfig, AppConfigSchema } from '../../src/config';
import { TokenService } from '../../src/providers/TokenService';
import { createApp } from '../../src/setup';
import { stopApp } from '../../src/shutdown';

export const MONGO_URL = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27127/?directConnection=true';

export interface TestApi {
  app: App;
  db: ReturnType<MongoClient['db']>;
  mongoClient: MongoClient;
  start(): Promise<void>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  close(): Promise<void>;
  token?: string;
  seedUser(assignments?: RoleAssignment[], username?: string): Promise<import('@erp-ocr/schema').User>;
  login(username?: string, password?: string): Promise<string>;
}

/** One app per Vitest file/module graph, with its own database and independent cleanup connection. */
export async function prepareTestApi(
  overrides: Partial<AppConfig> = {},
  providers: readonly ProviderLike[] = [],
): Promise<TestApi> {
  const config = AppConfigSchema.parse({
    port: 0,
    databaseURL: MONGO_URL,
    databaseName: `template-api-test-${randomUUID()}`,
    mongoTimeoutMS: 1000,
    printLogLevel: 'error',
    ...overrides,
  });
  const cleanupClient = new MongoClient(MONGO_URL);
  const db = cleanupClient.db(config.databaseName);
  const testVerifier = Provider.value(TokenService, {
    async verify(token: string) {
      return token.startsWith('test-')
        ? {
            issuer: config.authIssuer,
            subject: token.slice('test-'.length),
            sessionId: new ObjectId(),
            issuedAt: new Date(),
          }
        : null;
    },
  } as TokenService);
  const app = await createApp({ config: Provider.value(AppConfig, config), providers: [testVerifier, ...providers] });
  const mongoClient = await container.resolve<MongoClient>(MONGO_CLIENT());
  const api: TestApi = {
    app,
    db,
    mongoClient,
    async start() {
      await app.start();
      if (app.status !== 'ready') throw app.error ?? new Error(`Unexpected app status: ${app.status}`);
      if (!app.koaApp.server.listening) await once(app.koaApp.server, 'listening');
    },
    async seedUser(assignments = [{ role: 'admin', scope: { kind: 'global' } }], username = 'admin') {
      const user = await (
        await container.resolve(UserRepository)
      ).create({
        authIssuer: config.authIssuer,
        authSubject: `test-${username}`,
        name: username,
        status: 'active',
        roleAssignments: assignments,
      });
      return user;
    },
    async login(username = 'admin') {
      this.token = `test-test-${username}`;
      return this.token;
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
      }
    },
  };
  return api;
}
