import { MIGRATIONS_COLLECTION, runMigration } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openTestDb, TestDb } from '../../../test/testDb';
import { NewContract, NewUpload } from './0006-2026-12-21';
import { CORE_MIGRATIONS } from './index';

let testDb: TestDb;
let db: Db;
// From the set, as the migrator finds it.
const migration = CORE_MIGRATIONS.migrations.find((m) => m.name === '0006-2026-12-21')!;
const UPLOADS = 'userFile';
const CONTRACTS = 'serviceContract';
/** Any document, an odd `_id` too. */
type Doc = { _id: ObjectId | string; [field: string]: unknown };
const uploads = () => db.collection<Doc>(UPLOADS);
const contracts = () => db.collection<Doc>(CONTRACTS);

beforeAll(async () => {
  testDb = await openTestDb();
  db = testDb.db;
});

afterAll(() => testDb?.close());

beforeEach(async () => {
  for (const name of [UPLOADS, CONTRACTS, MIGRATIONS_COLLECTION]) {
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

const createdAt = new Date('2026-12-17T05:26:45.682Z');
const uploader = new ObjectId();

/** Frozen: an upload as erp-ocr stored it on 2026-12-21, written straight into the database. */
async function seedUpload(fields: Record<string, unknown> = {}) {
  const doc: Doc = {
    _id: new ObjectId(),
    type: 'TenderDocument',
    filename: 'tender.pdf',
    contentType: 'application/pdf',
    size: 58076,
    sha256: 'fec9a720670292c8837a33746fbb9b3fba14221d8197abbf6870fd93f5054aa2',
    uploadedBy: uploader,
    createdAt,
    updatedAt: createdAt,
    fid: new ObjectId(),
    ...fields,
  };
  await uploads().insertOne(doc);
  return doc._id;
}

/** Frozen: a service contract as erp-ocr stored it on 2026-12-21. */
async function seedContract(fields: Record<string, unknown> = {}) {
  const doc: Doc = {
    _id: new ObjectId(),
    jobNumber: '2202EM24T',
    name: 'Tender',
    locationsConfirmedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...fields,
  };
  await contracts().insertOne(doc);
  return doc._id;
}

const all = async () => ({
  uploads: await uploads().find().toArray(),
  contracts: await contracts().find().toArray(),
});

describe('migration 0006-2026-12-21', () => {
  it("gives uploads saferp's file type, group and uploader text, in saferp's key order", async () => {
    const tender = await seedUpload();
    const fs251 = await seedUpload({ type: 'Fs251Document', filename: 'fs251.pdf' });

    expect(await run()).toEqual({ changed: { "uploads given saferp's file type and group": 2 }, notes: [] });
    const migrated = (await uploads().findOne({ _id: tender }))!;
    NewUpload.parse(migrated);
    expect(migrated).toMatchObject({
      groupId: 'testGroupId',
      type: 'AttachmentFile',
      uploadedBy: uploader.toHexString(),
    });
    expect(Object.keys(migrated)).toEqual([
      '_id',
      'groupId',
      'type',
      'filename',
      'contentType',
      'size',
      'sha256',
      'uploadedBy',
      'createdAt',
      'updatedAt',
      'fid',
    ]);
    expect(await uploads().findOne({ _id: fs251 })).toMatchObject({ type: 'CertificateSignatureImage' });
  });

  it("gives contracts saferp's group before the job number", async () => {
    const contract = await seedContract();

    expect(await run()).toEqual({ changed: { "service contracts given saferp's group": 1 }, notes: [] });
    const migrated = (await contracts().findOne({ _id: contract }))!;
    NewContract.parse(migrated);
    expect(Object.keys(migrated)).toEqual([
      '_id',
      'groupId',
      'jobNumber',
      'name',
      'locationsConfirmedAt',
      'createdAt',
      'updatedAt',
    ]);
    expect(migrated.groupId).toBe('testGroupId');
  });

  it("leaves saferp's uploads and contracts that already have a group", async () => {
    await seedUpload({ type: 'ContractorLogo', uploadedBy: undefined });
    await seedContract({ groupId: 'otherGroup' });
    const before = await all();

    expect(await run()).toEqual({ changed: {}, notes: [] });
    expect(await all()).toEqual(before);
  });

  it('changes and reports nothing when run again', async () => {
    await seedUpload();
    await seedContract();
    await run();
    const before = await all();

    expect(await run()).toEqual({ changed: {}, notes: [] });
    expect(await all()).toEqual(before);
  });

  it('dry run: changes nothing and reports what the real run does', async () => {
    await seedUpload();
    await seedContract();
    const before = await all();

    const dry = await run({ dryRun: true });
    expect(await all()).toEqual(before);
    expect(await run()).toEqual(dry);
  });

  it('reports, skips and leaves documents not in the old shape', async () => {
    const odd = await seedUpload({ _id: 'not an id' });
    const oddContract = await seedContract({ jobNumber: 42 });
    const before = await all();

    const report = await run();
    expect(report.changed).toEqual({});
    expect(report.notes).toEqual([
      expect.stringContaining(`Skipped upload ${String(odd)}`),
      expect.stringContaining(`Skipped service contract ${String(oddContract)}`),
    ]);
    expect(await all()).toEqual(before);
  });
});
