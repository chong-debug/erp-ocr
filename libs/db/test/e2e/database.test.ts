import { checkMigrated, MIGRATIONS_COLLECTION, type MigrationRecord, type NamedMigration } from '@erp-ocr/migrate';
import { MongoORM, Repository } from '@jig-software/mongo-orm';
import { objectId } from '@jig-software/zod-bson';
import { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CORE_MIGRATIONS } from '../../src/core/migrations';
import { isDatabaseEmpty } from '../../src/shared';
import { openTestDb, type TestDb } from '../testDb';

let testDb: TestDb;
let db: Db;

beforeAll(async () => {
  testDb = await openTestDb();
  db = testDb.db;
});

beforeEach(async () => {
  await db.dropDatabase();
});

afterAll(() => testDb?.close());

/** A test-only migration, never exported by the application's migration set. */
const pending: NamedMigration = {
  name: '0001-2026-11-01',
  async up(database, { session }) {
    await database.collection('fixtures').insertOne({ migrated: true }, { session });
    return { changed: { fixtures: 1 }, notes: [] };
  },
};

describe('database migration set', () => {
  it('baselines a new database to the whole set, and its guard creates no application collections', async () => {
    const names = CORE_MIGRATIONS.migrations.map((m) => m.name);
    expect(await checkMigrated(db, CORE_MIGRATIONS)).toEqual({ baseline: names, version: names.length });
    expect((await db.listCollections().toArray()).map((c) => c.name)).toEqual(
      names.length ? [MIGRATIONS_COLLECTION] : [],
    );
  });

  it('empty collections and migration bookkeeping do not count as application documents', async () => {
    await db.createCollection('fixtures');
    await db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).insertOne({
      _id: '0001-2026-11-01',
      ranAt: new Date(),
      appVersion: 'test',
    });
    expect(await isDatabaseEmpty(db)).toBe(true);
    await db.collection('fixtures').insertOne({ value: 'data' });
    expect(await isDatabaseEmpty(db)).toBe(false);
  });

  it('baselines a new database without relying on a business collection', async () => {
    const set = { ...CORE_MIGRATIONS, migrations: [pending] };
    expect(await checkMigrated(db, set)).toEqual({ baseline: [pending.name], version: 1 });
    expect(await db.collection('fixtures').countDocuments()).toBe(0);
    expect(await db.collection(MIGRATIONS_COLLECTION).findOne()).toMatchObject({ baseline: true });
  });

  it('refuses pending migrations when any application collection contains data', async () => {
    await db.collection('arbitraryFixtures').insertOne({ value: 'data' });
    await expect(checkMigrated(db, { ...CORE_MIGRATIONS, migrations: [pending] })).rejects.toThrow(/have not run/);
    expect(await db.collection(MIGRATIONS_COLLECTION).countDocuments()).toBe(0);
  });

  it('refuses unknown migration records even with no application data', async () => {
    await db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).insertOne({
      _id: pending.name,
      ranAt: new Date(),
      appVersion: 'future',
    });
    await expect(checkMigrated(db, CORE_MIGRATIONS)).rejects.toThrow(/does not know/);
  });
});

describe('repository skeleton', () => {
  it('extends the shared metadata schema and persists through the existing Mongo ORM', async () => {
    const Fixture = z.object({
      _id: objectId(),
      createdAt: z.date(),
      updatedAt: z.date(),
      value: z.string(),
    });
    const FixtureRepository = Repository.extend('FixtureRepository', {
      schema: Fixture,
      autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
    });
    const fixtureRepository = new FixtureRepository();
    const orm = new MongoORM(db.databaseName, { fixtures: fixtureRepository });
    orm.setClient(db.client);
    await orm.initialize();

    const created = await fixtureRepository.create({ value: 'example' });
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
    expect(await fixtureRepository.findOne({ _id: created._id })).toEqual(created);
    expect(await isDatabaseEmpty(db)).toBe(false);
  });
});
