import { MIGRATIONS_COLLECTION, runMigration } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb, TestDb } from '../../../test/testDb';
import { ContractualLocationNew } from './0003-2026-12-17';
import { CORE_MIGRATIONS } from './index';

let testDb: TestDb;
let db: Db;
// From the set, as the migrator finds it.
const migration = CORE_MIGRATIONS.migrations.find((m) => m.name === '0003-2026-12-17')!;
const LOCATIONS = 'contractualLocations';
/** Any document, an odd `_id` too. */
type Doc = { _id: ObjectId | string; [field: string]: unknown };
const locations = () => db.collection<Doc>(LOCATIONS);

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

/** Frozen: a contractual location as erp-ocr stored it on 2026-12-17, written straight into the database. */
async function seedLocation(fields: Record<string, unknown> = {}) {
  const doc: Doc = {
    _id: new ObjectId(),
    contract: new ObjectId(),
    contractualCode: 'A1.9',
    contractualName: 'Prince of Wales Hospital – Main Clinical Block and Trauma Centre',
    department: 'Hospital Authority',
    address: { address1: '', chiAddress1: '' },
    region: 'NTE',
    geometry: null,
    mailTo: [],
    mailCc: [],
    defaultInspectionTeam: null,
    defaultEmergencyCallTeam: null,
    ocrJobId: '6b237295495c22833018d810',
    sourcePage: '1',
    warnings: ['Parent heading: Prince of Wales Hospital'],
    createdAt: new Date('2026-12-17T06:00:00.000Z'),
    updatedAt: new Date('2026-12-17T06:00:00.000Z'),
    ...fields,
  };
  await locations().insertOne(doc);
  return doc._id;
}

const locationOf = (_id: Doc['_id']) => locations().findOne({ _id });
const allLocations = () => locations().find().toArray();

describe('migration 0003-2026-12-17', () => {
  it("stores contractual locations as saferp's, without the tender's provenance", async () => {
    const location = await seedLocation();

    expect(await run()).toEqual({ changed: { 'contractual locations stored as saferp': 1 }, notes: [] });
    const migrated = (await locationOf(location))!;
    ContractualLocationNew.parse(migrated);
    expect(Object.keys(migrated)).toEqual([
      '_id',
      'groupId',
      'contract',
      'serviceReport',
      'contractualCode',
      'contractualName',
      'department',
      'address',
      'addressRecord',
      'region',
      'geometry',
      'mailTo',
      'mailCc',
      'defaultEmergencyCallTeam',
      'defaultInspectionTeam',
      'createdAt',
      'updatedAt',
    ]);
    expect(migrated).toMatchObject({
      groupId: 'testGroupId',
      serviceReport: null,
      department: 'Hospital Authority',
      region: 'NTE',
      addressRecord: [],
      address: { address1: '', address2: null, address3: null, chiAddress1: '', chiAddress2: null, chiAddress3: null },
    });
  });

  it('clears printed recipients and teams, keeps IDs and notes what it cleared', async () => {
    const contact = new ObjectId();
    const team = new ObjectId();
    const location = await seedLocation({
      mailTo: ['manager@example.com', contact],
      mailCc: [],
      defaultInspectionTeam: 'Team A',
      defaultEmergencyCallTeam: team,
    });

    const report = await run();
    expect(report.notes).toEqual([
      `Cleared mailTo manager@example.com, defaultInspectionTeam Team A of contractual location ${String(location)}: not saferp IDs; the draft keeps them.`,
    ]);
    expect(await locationOf(location)).toMatchObject({
      mailTo: [contact],
      defaultInspectionTeam: null,
      defaultEmergencyCallTeam: team,
    });
  });

  it('changes and reports nothing when run again', async () => {
    await seedLocation({ mailTo: ['manager@example.com'] });
    await run();
    const before = await allLocations();

    expect(await run()).toEqual({ changed: {}, notes: [] });
    expect(await allLocations()).toEqual(before);
  });

  it('dry run: changes nothing and reports what the real run does', async () => {
    await seedLocation();
    const before = await allLocations();

    const dry = await run({ dryRun: true });
    expect(await allLocations()).toEqual(before);
    expect(await run()).toEqual(dry);
  });

  it('reports, skips and leaves documents not in the old shape', async () => {
    const odd = await seedLocation({ _id: 'not an id' });
    const before = await locationOf(odd);

    const report = await run();
    expect(report.changed).toEqual({});
    expect(report.notes).toEqual([expect.stringContaining(`Skipped contractual location ${String(odd)}`)]);
    expect(await locationOf(odd)).toEqual(before);
  });
});
