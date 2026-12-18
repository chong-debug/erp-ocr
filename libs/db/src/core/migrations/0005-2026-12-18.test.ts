import { MIGRATIONS_COLLECTION, runMigration } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb, TestDb } from '../../../test/testDb';
import { RENAMES } from './0005-2026-12-18';
import { CORE_MIGRATIONS } from './index';

let testDb: TestDb;
let db: Db;
// From the set, as the migrator finds it.
const migration = CORE_MIGRATIONS.migrations.find((m) => m.name === '0005-2026-12-18')!;
const ALL: readonly string[] = RENAMES.flat();

beforeAll(async () => {
  testDb = await openTestDb();
  db = testDb.db;
});

afterAll(() => testDb?.close());

beforeEach(async () => {
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name));
  for (const name of [...ALL, MIGRATIONS_COLLECTION]) if (names.has(name)) await db.collection(name).drop();
});

/** Through the runner, as the migrator runs it: recorded unless a dry run. */
async function run({ dryRun = false } = {}) {
  const report = await runMigration(db, migration, { dryRun });
  // So the same test can run it again.
  await db.collection(MIGRATIONS_COLLECTION).deleteMany({});
  return report;
}

/** Frozen: a site and a contract as erp-ocr stored them on 2026-12-18, and a target created empty at startup. */
async function seed() {
  const site = { _id: new ObjectId(), name: 'A1.1.1', contractualCode: 'A1.1' };
  await db.collection('locations').insertOne(site);
  await db.collection('locations').createIndex({ contractualCode: 1 });
  await db.collection('serviceContracts').insertOne({ _id: new ObjectId(), jobNumber: 'SC-1' });
  await db.createCollection('location');
  return site;
}

const collections = async () =>
  (await db.listCollections({}, { nameOnly: true }).toArray())
    .map(({ name }) => name)
    .filter((name) => ALL.includes(name))
    .sort();

describe('migration 0005-2026-12-18', () => {
  it("renames the collections to saferp's names, with their documents and indexes", async () => {
    const site = await seed();

    expect(await run()).toEqual({
      changed: {
        'locations renamed to location (documents)': 1,
        'serviceContracts renamed to serviceContract (documents)': 1,
      },
      notes: [],
    });
    expect(await collections()).toEqual(['location', 'serviceContract']);
    expect(await db.collection('location').findOne({ _id: site._id })).toEqual(site);
    expect((await db.collection('location').indexes()).map((index) => index.name)).toContain('contractualCode_1');
  });

  it('changes and reports nothing when run again', async () => {
    await seed();
    await run();

    expect(await run()).toEqual({ changed: {}, notes: [] });
    expect(await collections()).toEqual(['location', 'serviceContract']);
  });

  it('dry run: changes nothing and reports what the real run does', async () => {
    await seed();
    const before = await collections();

    const dry = await run({ dryRun: true });
    expect(await collections()).toEqual(before);
    expect(await run()).toEqual(dry);
  });

  it('leaves a collection whose target already holds documents', async () => {
    await seed();
    await db.collection('location').insertOne({ _id: new ObjectId(), name: 'from saferp' });

    const report = await run();
    expect(report.changed).toEqual({ 'serviceContracts renamed to serviceContract (documents)': 1 });
    expect(report.notes).toEqual([expect.stringContaining('Left locations (1 documents)')]);
    expect(await db.collection('locations').countDocuments()).toBe(1);
    expect(await db.collection('location').countDocuments()).toBe(1);
  });
});
