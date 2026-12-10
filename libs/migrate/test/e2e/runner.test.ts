import { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  checkMigrated,
  NamedMigration,
  MIGRATIONS_COLLECTION,
  migrationState,
  MigrationStateError,
  runMigration,
  runMigrations,
} from '../../src';
import { openTestDb, TestDb } from './testDb';

let testDb: TestDb;
let db: Db;

beforeAll(async () => {
  testDb = await openTestDb();
  db = testDb.db;
});

afterAll(() => testDb?.close());

beforeEach(async () => {
  for (const name of [MIGRATIONS_COLLECTION, 'things', 'markers']) await db.collection(name).deleteMany({});
});

/** Inserts `{ by: name }` into `things` through its session; `fail` throws after writing. */
function fake(name: string, { fail = false, transaction = true } = {}): NamedMigration {
  return {
    name,
    ...(transaction ? {} : { transaction: false as const }),
    async up(db, { session, dryRun }) {
      if (!dryRun) await db.collection('things').insertOne({ by: name }, { session });
      if (fail) throw new Error(`${name} failed`);
      return { changed: { things: 1 }, notes: [] };
    },
  };
}

const things = async () => (await db.collection('things').find().toArray()).map((t) => t.by);
const recorded = async () =>
  (await db.collection(MIGRATIONS_COLLECTION).find().sort({ _id: 1 }).toArray()).map((r) => r._id);
const isEmpty = async (db: Db) => !(await db.collection('markers').findOne());
const set = (migrations: NamedMigration[]) => ({ name: 'test', migrations, isEmpty });

describe('runMigration', () => {
  it('commits the changes with the record', async () => {
    expect(await runMigration(db, fake('0001-a'), { dryRun: false })).toEqual({ changed: { things: 1 }, notes: [] });
    expect(await things()).toEqual(['0001-a']);
    const [record] = await db.collection(MIGRATIONS_COLLECTION).find().toArray();
    expect(record).toMatchObject({ _id: '0001-a', appVersion: 'dev' });
    expect(record!.ranAt).toBeInstanceOf(Date);
  });

  it('a failure rolls back its changes and records nothing', async () => {
    await expect(runMigration(db, fake('0001-a', { fail: true }), { dryRun: false })).rejects.toThrow('failed');
    expect(await things()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it('a dry run runs it, then rolls it back: same report, nothing changed or recorded', async () => {
    expect(await runMigration(db, fake('0001-a'), { dryRun: true })).toEqual({ changed: { things: 1 }, notes: [] });
    expect(await things()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it('without a transaction: no session, and the dry run is its own', async () => {
    const seen: unknown[] = [];
    const migration: NamedMigration = {
      name: '0001-a',
      transaction: false,
      async up(_db, context) {
        seen.push(context);
        return { changed: {}, notes: [] };
      },
    };
    await runMigration(db, migration, { dryRun: true });
    await runMigration(db, migration, { dryRun: false });
    expect(seen).toEqual([
      { session: undefined, dryRun: true },
      { session: undefined, dryRun: false },
    ]);
    expect(await recorded()).toEqual(['0001-a']);
  });

  it('without a transaction, a failure keeps what it changed: it must be safe to resume', async () => {
    await expect(
      runMigration(db, fake('0001-a', { fail: true, transaction: false }), { dryRun: false }),
    ).rejects.toThrow();
    expect(await things()).toEqual(['0001-a']);
    expect(await recorded()).toEqual([]);
  });
});

describe('runMigrations', () => {
  it('runs the pending ones in order and records each; recorded ones are skipped', async () => {
    const list = [fake('0001-a'), fake('0002-b'), fake('0003-c')];
    await runMigration(db, list[1]!, { dryRun: false });
    const reports: string[] = [];
    expect(await runMigrations(db, list, { dryRun: false, onReport: (name) => reports.push(name) })).toEqual([
      '0001-a',
      '0003-c',
    ]);
    expect(reports).toEqual(['0001-a', '0003-c']);
    expect(await things()).toEqual(['0002-b', '0001-a', '0003-c']);
    expect(await recorded()).toEqual(['0001-a', '0002-b', '0003-c']);
    expect(await runMigrations(db, list, { dryRun: false })).toEqual([]);
  });

  it('stops at the first that fails: those before stay, it and the rest stay pending', async () => {
    const list = [fake('0001-a'), fake('0002-b', { fail: true }), fake('0003-c')];
    await expect(runMigrations(db, list, { dryRun: false })).rejects.toThrow('0002-b failed');
    expect(await things()).toEqual(['0001-a']);
    expect((await migrationState(db, list)).pending).toEqual(['0002-b', '0003-c']);
  });

  it('a dry run leaves nothing', async () => {
    expect(await runMigrations(db, [fake('0001-a'), fake('0002-b')], { dryRun: true })).toEqual(['0001-a', '0002-b']);
    expect(await things()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it('refuses a database a newer release migrated', async () => {
    await runMigrations(db, [fake('0001-a'), fake('0002-b')], { dryRun: false });
    await expect(runMigrations(db, [fake('0001-a')], { dryRun: false })).rejects.toThrow(
      /does not know: 0002-b \(database at version 2; this release knows up to 0001-a\)/,
    );
  });
});

describe('migrationState', () => {
  it('lists each with its record, the pending, the unknown, and the derived version', async () => {
    await runMigrations(db, [fake('0001-a'), fake('0002-b'), fake('0007-z')], { dryRun: false });
    const state = await migrationState(db, [fake('0001-a'), fake('0002-b'), fake('0003-c')]);
    expect(state.migrations.map((m) => [m.name, m.record?._id ?? null])).toEqual([
      ['0001-a', '0001-a'],
      ['0002-b', '0002-b'],
      ['0003-c', null],
    ]);
    expect(state.pending).toEqual(['0003-c']);
    expect(state.unknown.map((r) => r._id)).toEqual(['0007-z']);
    expect(state.version).toBe(7);
    expect((await migrationState(db, [])).version).toBe(7);
  });

  it('version 0 with nothing recorded', async () => {
    expect((await migrationState(db, [fake('0001-a')])).version).toBe(0);
  });
});

describe('checkMigrated (the servers guard)', () => {
  it('passes when every migration has run', async () => {
    const list = [fake('0001-a'), fake('0002-b')];
    await db.collection('markers').insertOne({});
    await runMigrations(db, list, { dryRun: false });
    expect(await checkMigrated(db, set(list))).toEqual({ baseline: [], version: 2 });
  });

  it('throws, naming the pending ones, on a database with data', async () => {
    const list = [fake('0001-a'), fake('0002-b')];
    await db.collection('markers').insertOne({});
    await runMigrations(db, list.slice(0, 1), { dryRun: false });
    const err = await checkMigrated(db, set(list)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MigrationStateError);
    expect((err as Error).message).toMatch(/have not run: 0002-b \(database at version 1\)/);
  });

  it('on an empty database records them as a baseline, without running them', async () => {
    expect(await checkMigrated(db, set([fake('0001-a'), fake('0002-b')]))).toEqual({
      baseline: ['0001-a', '0002-b'],
      version: 2,
    });
    expect(await things()).toEqual([]);
    const records = await db.collection(MIGRATIONS_COLLECTION).find().toArray();
    expect(records.map((r) => [r._id, r.baseline])).toEqual([
      ['0001-a', true],
      ['0002-b', true],
    ]);
  });

  it('refuses a database a newer release migrated, even an otherwise empty one', async () => {
    await runMigrations(db, [fake('0001-a'), fake('0002-b')], { dryRun: false });
    await expect(checkMigrated(db, set([fake('0001-a')]))).rejects.toThrow(/does not know: 0002-b/);
  });
});
