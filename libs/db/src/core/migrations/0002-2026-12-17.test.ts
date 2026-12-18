import { MIGRATIONS_COLLECTION, runMigration } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb, TestDb } from '../../../test/testDb';
import { LocationNew } from './0002-2026-12-17';
import { CORE_MIGRATIONS } from './index';

let testDb: TestDb;
let db: Db;
// From the set, as the migrator finds it.
const migration = CORE_MIGRATIONS.migrations.find((m) => m.name === '0002-2026-12-17')!;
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

/** Frozen: a site as stored after migration 0001 on 2026-12-17, written straight into the database. */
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
    addressRecord: [],
    closingPeriods: [],
    description: '',
    extraFields: {},
    groupId: 'testGroupId',
    inspectionOpeningPeriods: [],
    inspectionSystemCode: [],
    ...fields,
  };
  await locations().insertOne(doc);
  return doc._id;
}

const siteOf = (_id: Site['_id']) => locations().findOne({ _id });
const allSites = () => locations().find().toArray();

const SAFERP_ORDER = [
  '_id',
  'contract',
  'groupId',
  'name',
  'type',
  'contractualName',
  'contractualCode',
  'description',
  'remarks',
  'organization',
  'division',
  'region',
  'address',
  'addressRecord',
  'geometry',
  'inspectionFrequency',
  'inspectionSystemCode',
  'normalOpeningPeriods',
  'closingPeriods',
  'inspectionOpeningPeriods',
  'contacts',
  'defaultInspectionTeam',
  'defaultEmergencyCallTeam',
  'extraFields',
  'assignedAt',
  'fs251DeadlineAt',
  'createdAt',
  'updatedAt',
];

describe('migration 0002-2026-12-17', () => {
  it("stores sites in saferp's order with empty fields as null, keeping their values", async () => {
    const region = 'NTW';
    const site = await seedSite({ region, extraOcr: 'kept' });

    expect(await run()).toEqual({ changed: { 'locations stored in saferp order': 1 }, notes: [] });
    const migrated = (await siteOf(site))!;
    LocationNew.parse(migrated);
    expect(Object.keys(migrated)).toEqual([...SAFERP_ORDER.slice(0, -2), 'extraOcr', 'createdAt', 'updatedAt']);
    expect(Object.keys(migrated['address'] as object)).toEqual([
      'address1',
      'address2',
      'address3',
      'chiAddress1',
      'chiAddress2',
      'chiAddress3',
    ]);
    expect(migrated).toMatchObject({
      region,
      organization: null,
      division: null,
      contacts: null,
      assignedAt: null,
      fs251DeadlineAt: null,
      address: { address1: 'Tuen Mun Eye Centre - G03 Class 2.2 D.G. Store No. 1', address2: null, chiAddress3: null },
      extraOcr: 'kept',
      name: 'A2.44.1',
    });
  });

  it('changes and reports nothing when run again', async () => {
    await seedSite();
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
