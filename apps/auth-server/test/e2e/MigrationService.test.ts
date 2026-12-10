import { AUTH_MIGRATIONS } from '@erp-ocr/db/migrations';
import { runMigrations, type MigrationSet } from '@erp-ocr/migrate';
import { Provider } from '@jig-software/mini-di';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATION_SET } from '../../src/providers/MigrationService';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const fixtureSet: MigrationSet = {
  ...AUTH_MIGRATIONS,
  migrations: [
    {
      name: '0001-2026-11-01',
      async up(db, { session }) {
        await db.collection('fixtures').updateMany({}, { $set: { migrated: true } }, { session });
        return { changed: { fixtures: 1 }, notes: [] };
      },
    },
  ],
};

beforeAll(async () => {
  api = await prepareTestApi({}, [Provider.value(MIGRATION_SET, fixtureSet)]);
  api.app.autoRestartDelay = 30;
  await api.db.collection('fixtures').insertOne({ migrated: false });
});

afterAll(() => api?.close());

describe('migration startup guard', () => {
  it('holds HTTP back until pending migrations run, then recovers through the lifecycle', async () => {
    await api.app.start();
    expect(api.app.koaApp.server.listening).toBe(false);
    expect(api.app.error?.message).toContain('have not run');
    await runMigrations(api.db, fixtureSet.migrations, { dryRun: false });
    await expect.poll(() => api.app.status).toBe('ready');
    expect((await api.fetch('/healthz')).status).toBe(200);
    expect(await api.db.collection('fixtures').findOne()).toMatchObject({ migrated: true });
  });
});
