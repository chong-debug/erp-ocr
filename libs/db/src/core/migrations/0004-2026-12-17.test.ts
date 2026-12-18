import { MIGRATIONS_COLLECTION, runMigration } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb, TestDb } from '../../../test/testDb';
import { CORE_MIGRATIONS } from './index';

let testDb: TestDb;
let db: Db;
// From the set, as the migrator finds it.
const migration = CORE_MIGRATIONS.migrations.find((m) => m.name === '0004-2026-12-17')!;
const SITES = 'locations';
const PARENTS = 'contractualLocations';
/** Any document, an odd `_id` too. */
type Doc = { _id: ObjectId | string; [field: string]: unknown };
const sites = () => db.collection<Doc>(SITES);

const contract = new ObjectId();
const inspectionTeam = new ObjectId();
const geometry = { type: 'Point', coordinates: [114.2, 22.38] };

beforeAll(async () => {
  testDb = await openTestDb();
  db = testDb.db;
});

afterAll(() => testDb?.close());

beforeEach(async () => {
  for (const name of [SITES, PARENTS, MIGRATIONS_COLLECTION]) {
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

/** Frozen: a contractual location as stored on 2026-12-17, written straight into the database. */
async function seedParent(fields: Record<string, unknown> = {}) {
  await db.collection<Doc>(PARENTS).insertOne({
    _id: new ObjectId(),
    groupId: 'testGroupId',
    contract,
    serviceReport: null,
    contractualCode: 'A1.9',
    contractualName: 'Prince of Wales Hospital',
    department: 'Hospital Authority',
    address: {
      address1: 'Prince of Wales Hospital',
      address2: null,
      address3: null,
      chiAddress1: '威爾斯親王醫院',
      chiAddress2: null,
      chiAddress3: null,
    },
    addressRecord: [],
    region: 'NTE',
    geometry,
    mailTo: [],
    mailCc: [],
    defaultEmergencyCallTeam: null,
    defaultInspectionTeam: inspectionTeam,
    ...fields,
  });
}

/** Frozen: a site as stored on 2026-12-17 (saferp's order, blanks as null), written straight into the database. */
async function seedSite(fields: Record<string, unknown> = {}) {
  const doc: Doc = {
    _id: new ObjectId(),
    contract,
    groupId: 'testGroupId',
    name: 'A1.9.1',
    type: 'Hospital',
    contractualName: 'Prince of Wales Hospital',
    contractualCode: 'A1.9',
    description: '',
    remarks: null,
    organization: null,
    division: null,
    region: null,
    address: {
      address1: 'Prince of Wales Hospital',
      address2: 'Whole Building',
      address3: null,
      chiAddress1: '',
      chiAddress2: null,
      chiAddress3: null,
    },
    addressRecord: [],
    geometry: null,
    inspectionFrequency: 'Annually',
    inspectionSystemCode: [],
    normalOpeningPeriods: [],
    closingPeriods: [],
    inspectionOpeningPeriods: [],
    contacts: null,
    defaultInspectionTeam: null,
    defaultEmergencyCallTeam: null,
    extraFields: {},
    assignedAt: null,
    fs251DeadlineAt: null,
    ...fields,
  };
  await sites().insertOne(doc);
  return doc._id;
}

const siteOf = (_id: Doc['_id']) => sites().findOne({ _id });
const allSites = () => sites().find().toArray();

describe('migration 0004-2026-12-17', () => {
  it('stores on a site what it lacks from its contractual location, in place', async () => {
    await seedParent();
    const site = await seedSite();
    const keys = Object.keys((await siteOf(site))!);

    expect(await run()).toEqual({ changed: { 'sites given their contractual location fields': 1 }, notes: [] });
    const migrated = (await siteOf(site))!;
    expect(migrated).toMatchObject({
      region: 'NTE',
      division: 'Hospital Authority',
      geometry,
      defaultInspectionTeam: inspectionTeam,
      defaultEmergencyCallTeam: null,
      address: { address1: 'Prince of Wales Hospital', address2: 'Whole Building', chiAddress1: '威爾斯親王醫院' },
    });
    expect(Object.keys(migrated)).toEqual(keys);
  });

  it("keeps the site's own values and leaves sites of other contractual locations", async () => {
    await seedParent();
    const own = await seedSite({ region: 'KLC', division: 'Own division' });
    const other = await seedSite({ contractualCode: 'A2.1' });
    const otherBefore = await siteOf(other);

    await run();
    expect(await siteOf(own)).toMatchObject({ region: 'KLC', division: 'Own division', geometry });
    expect(await siteOf(other)).toEqual(otherBefore);
  });

  it('changes and reports nothing when run again', async () => {
    await seedParent();
    await seedSite();
    await run();
    const before = await allSites();

    expect(await run()).toEqual({ changed: {}, notes: [] });
    expect(await allSites()).toEqual(before);
  });

  it('dry run: changes nothing and reports what the real run does', async () => {
    await seedParent();
    await seedSite();
    const before = await allSites();

    const dry = await run({ dryRun: true });
    expect(await allSites()).toEqual(before);
    expect(await run()).toEqual(dry);
  });

  it('reports, skips and leaves documents not in the old shape', async () => {
    await seedParent();
    const odd = await seedSite({ _id: 'not an id' });
    const before = await siteOf(odd);

    const report = await run();
    expect(report.changed).toEqual({});
    expect(report.notes).toEqual([expect.stringContaining(`Skipped site ${String(odd)}`)]);
    expect(await siteOf(odd)).toEqual(before);
  });
});
