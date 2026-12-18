import { MIGRATIONS_COLLECTION, runMigration } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb, TestDb } from '../../../test/testDb';
import { LocationNew } from './0001-2026-12-17';
import { CORE_MIGRATIONS } from './index';

let testDb: TestDb;
let db: Db;
// From the set, as the migrator finds it.
const migration = CORE_MIGRATIONS.migrations.find((m) => m.name === '0001-2026-12-17')!;
const LOCATIONS = 'locations';
/** Any document, an odd `_id` too. */
type Site = { _id: ObjectId | string; [field: string]: unknown };
const locations = () => db.collection<Site>(LOCATIONS);

beforeAll(async () => {
  testDb = await openTestDb();
  db = testDb.db;
});

afterAll(() => testDb?.close());

beforeEach(async () => {
  for (const name of [LOCATIONS, MIGRATIONS_COLLECTION]) {
    await db.collection(name).deleteMany({});
  }
});

/** Through the runner, as the migrator runs it: in its transaction, recorded unless a dry run. */
async function run({ dryRun = false } = {}) {
  const report = await runMigration(db, migration, { dryRun });
  // So the same test can run it again.
  await db.collection(MIGRATIONS_COLLECTION).deleteMany({});
  return report;
}

/** Frozen: a site as erp-ocr stored it on 2026-12-17, written straight into the database. */
async function seedSite(fields: Record<string, unknown> = {}) {
  const doc: Site = {
    _id: new ObjectId(),
    contract: new ObjectId(),
    name: 'A2.44.1',
    type: 'FE',
    contractualName: 'Tuen Mun Eye Centre',
    contractualCode: 'A2.44',
    address: { address1: 'Tuen Mun Eye Centre - G03 Class 2.2 D.G. Store No. 1', chiAddress1: '' },
    geometry: null,
    inspectionFrequency: 'Annually',
    normalOpeningPeriods: [],
    remarks: '',
    createdAt: new Date('2026-12-17T07:14:22.016Z'),
    updatedAt: new Date('2026-12-17T07:14:22.016Z'),
    ...fields,
  };
  await locations().insertOne(doc);
  return doc._id;
}

const siteOf = (_id: Site['_id']) => locations().findOne({ _id });
const allSites = () => locations().find().toArray();

describe('migration 0001-2026-12-17', () => {
  it("gives sites saferp's required fields and clears organization text", async () => {
    const site = await seedSite();
    const typed = await seedSite({ organization: 'Hospital Authority', inspectionFrequency: null, remarks: 'Kept' });

    const report = await run();
    expect(report.changed).toEqual({ 'locations given saferp fields': 2 });
    expect(report.notes).toEqual([
      `Cleared organization text "Hospital Authority" of location ${String(typed)}: not an ID.`,
    ]);
    const migrated = await siteOf(site);
    LocationNew.parse(migrated);
    expect(migrated).toMatchObject({
      groupId: 'testGroupId',
      description: '',
      addressRecord: [],
      inspectionFrequency: 'Annually',
      inspectionSystemCode: [],
      closingPeriods: [],
      inspectionOpeningPeriods: [],
      extraFields: {},
      name: 'A2.44.1',
    });
    expect(await siteOf(typed)).toMatchObject({ organization: null, inspectionFrequency: 'Annually', remarks: 'Kept' });
  });

  it('keeps what a site already has', async () => {
    const organization = new ObjectId();
    const site = await seedSite({
      groupId: 'otherGroup',
      description: 'Store',
      organization,
      inspectionFrequency: 'Quarterly',
      inspectionSystemCode: [19, 24],
    });
    await run();
    expect(await siteOf(site)).toMatchObject({
      groupId: 'otherGroup',
      description: 'Store',
      organization,
      inspectionFrequency: 'Quarterly',
      inspectionSystemCode: [19, 24],
    });
  });

  it('changes and reports nothing when run again', async () => {
    await seedSite({ organization: 'Hospital Authority' });
    await run();
    const before = await allSites();

    expect(await run()).toEqual({ changed: {}, notes: [] });
    expect(await allSites()).toEqual(before);
  });

  it('dry run: changes nothing and reports what the real run does', async () => {
    await seedSite();
    const before = await allSites();

    const dry = await run({ dryRun: true });
    expect(await allSites()).toEqual(before);
    expect(await run()).toEqual(dry);
  });

  it('reports, skips and leaves documents not in the old shape', async () => {
    const odd = await seedSite({ _id: 'not an id' });
    const before = await siteOf(odd);

    const report = await run();
    expect(report.changed).toEqual({});
    expect(report.notes).toEqual([expect.stringContaining(`Skipped location ${String(odd)}`)]);
    expect(await siteOf(odd)).toEqual(before);
  });
});
