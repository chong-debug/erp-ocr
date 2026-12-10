import { Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { NamedMigration, MIGRATIONS_COLLECTION, migrateCli, MigrateCliOptions, MigrateTarget } from '../../src';
import { MONGO_URL, openTestDb, TestDb } from './testDb';

let testDb: TestDb;
let db: Db;
/** A second database, for the targets tests. */
let otherTestDb: TestDb;
let other: Db;

beforeAll(async () => {
  [testDb, otherTestDb] = await Promise.all([openTestDb(), openTestDb()]);
  db = testDb.db;
  other = otherTestDb.db;
});

afterAll(() => Promise.all([testDb?.close(), otherTestDb?.close()]));

beforeEach(async () => {
  for (const d of [db, other])
    for (const name of [MIGRATIONS_COLLECTION, 'things', 'markers']) await d.collection(name).deleteMany({});
});

function fake(name: string): NamedMigration {
  return {
    name,
    async up(db, { session }) {
      await db.collection('things').insertOne({ by: name }, { session });
      return { changed: { things: 1 }, notes: [`note from ${name}`] };
    },
  };
}

const LIST = [fake('0001-a'), fake('0002-b')];

/** A target on one of the test databases; the database has data once it has an `markers` document. */
function target(d: Db, { name = 'main', migrations = LIST, autoMigrate = false } = {}): MigrateTarget {
  return {
    name,
    databaseURL: MONGO_URL,
    databaseName: d.databaseName,
    set: { name: 'test', migrations, isEmpty: async (db) => !(await db.collection('markers').findOne()) },
    autoMigrate,
  };
}

/**
 * Runs the CLI against `targets` (one, on `db`, by default); its exit code and what it printed. With one target, the
 * output is given without its heading and indent.
 */
async function cli(
  args: string[],
  {
    migrations = LIST,
    autoMigrate = false,
    ...options
  }: Partial<MigrateCliOptions> & {
    migrations?: NamedMigration[];
    autoMigrate?: boolean;
  } = {},
) {
  const lines: string[] = [];
  const targets = options.targets ?? [target(db, { migrations, autoMigrate })];
  const code = await migrateCli(args, {
    targets,
    runCommand: 'migrate run',
    out: { info: (l) => lines.push(l), warn: (l) => lines.push(l) },
    ...options,
  });
  const single = targets.length === 1 && lines[0] === `main (${db.databaseName}):`;
  return { code, out: (single ? lines.slice(1).map((l) => l.slice(2)) : lines).join('\n') };
}

const thingsIn = async (d: Db) => (await d.collection('things').find().toArray()).map((t) => t.by);
const things = () => thingsIn(db);
const withData = (d = db) => d.collection('markers').insertOne({});

describe('migrate CLI', () => {
  it('start, empty database: records a baseline and succeeds', async () => {
    expect(await cli(['start'])).toEqual({
      code: 0,
      out: 'Empty database: recorded 0001-a, 0002-b as a baseline (version 2).',
    });
    expect(await things()).toEqual([]);
  });

  it('start, pending with autoMigrate off: lists them and fails, changing nothing', async () => {
    await withData();
    const { code, out } = await cli(['start']);
    expect(code).toBe(1);
    expect(out).toContain('Data migrations pending: 0001-a, 0002-b (database at version 0).');
    expect(out).toContain('autoMigrate is off: run them with `migrate run`');
    expect(await things()).toEqual([]);
  });

  it('start, pending with autoMigrate on: runs them', async () => {
    await withData();
    const { code, out } = await cli(['start'], { autoMigrate: true });
    expect(code).toBe(0);
    expect(out).toContain('0001-a: things: 1\n  note from 0001-a');
    expect(out).toContain('Ran 2 migration(s); database at version 2.');
    expect(await things()).toEqual(['0001-a', '0002-b']);
  });

  it('start, up to date: succeeds at once', async () => {
    await withData();
    await cli(['run']);
    expect(await cli(['start'])).toEqual({ code: 0, out: 'Database up to date (version 2).' });
  });

  it('start or run against a database a newer release migrated: fails', async () => {
    await withData();
    await cli(['run'], { migrations: [...LIST, fake('0003-c')] });
    for (const args of [['start'], ['run']]) {
      const { code, out } = await cli(args, { autoMigrate: true });
      expect(code).toBe(1);
      expect(out).toContain('does not know: 0003-c');
    }
  });

  it('run --dry-run reports, rolls back and records nothing', async () => {
    await withData();
    const { code, out } = await cli(['run', '--dry-run']);
    expect(code).toBe(0);
    expect(out).toContain('0002-b: things: 1 (dry run)');
    expect(out).toContain('Dry run: 2 pending; everything rolled back, nothing recorded.');
    expect(await things()).toEqual([]);
    expect(await db.collection(MIGRATIONS_COLLECTION).countDocuments()).toBe(0);
  });

  it('run with nothing pending', async () => {
    await cli(['start']);
    expect(await cli(['run'])).toEqual({ code: 0, out: 'No pending migrations.' });
  });

  it('status: each migration, any unknown, and the version', async () => {
    await withData();
    await cli(['run'], { migrations: [fake('0001-a'), fake('0005-x')] });
    const { code, out } = await cli(['status']);
    expect(code).toBe(0);
    expect(out).toMatch(/^0001-a {2}ran \S+Z \(dev\)\n0002-b {2}PENDING\n0005-x {2}ran, but unknown to this release/);
    expect(out).toContain('Database version: 5');
  });

  it('bad usage: exit 2 with the usage', async () => {
    for (const args of [[], ['frobnicate'], ['status', '--dry-run'], ['run', 'extra'], ['run', '--force']]) {
      const { code, out } = await cli(args);
      expect(code).toBe(2);
      expect(out).toContain('Usage: migrate COMMAND');
    }
  });

  it('--help: the usage, exit 0', async () => {
    const { code, out } = await cli(['--help']);
    expect(code).toBe(0);
    expect(out).toContain('Usage: migrate COMMAND');
  });
});

describe('migrate CLI, several targets', () => {
  const two = () => [target(db, { autoMigrate: true }), target(other, { name: 'other', autoMigrate: true })];

  it('runs each target in turn, under its name', async () => {
    await withData(db);
    await withData(other);
    const { code, out } = await cli(['start'], { targets: two() });
    expect(code).toBe(0);
    expect(out).toContain(`main (${db.databaseName}):\n  0001-a: things: 1`);
    expect(out).toContain(`other (${other.databaseName}):\n  0001-a: things: 1`);
    expect(await thingsIn(db)).toEqual(['0001-a', '0002-b']);
    expect(await thingsIn(other)).toEqual(['0001-a', '0002-b']);
  });

  it('--target runs only the one named; an unknown name is bad usage', async () => {
    await withData(other);
    expect((await cli(['run', '--target', 'other'], { targets: two() })).code).toBe(0);
    expect(await thingsIn(db)).toEqual([]);
    expect(await thingsIn(other)).toEqual(['0001-a', '0002-b']);
    const { code, out } = await cli(['run', '--target=nope'], { targets: two() });
    expect(code).toBe(2);
    expect(out).toContain('No target nope (targets: main, other).');
  });

  it('a target that fails, or cannot be reached, does not stop the others; the exit is 1', async () => {
    await withData(db);
    await withData(other);
    const failing: NamedMigration = {
      name: '0001-a',
      async up() {
        throw new Error('0001-a failed');
      },
    };
    const unreachable = {
      ...target(db, { name: 'down' }),
      databaseURL: 'mongodb://localhost:1/?serverSelectionTimeoutMS=200',
    };
    const { code, out } = await cli(['start'], {
      targets: [target(db, { migrations: [failing], autoMigrate: true }), unreachable, two()[1]!],
    });
    expect(code).toBe(1);
    expect(out).toContain('0001-a failed');
    expect(out).toMatch(/down \(.*\):\n {2}\S*Mongo\w*Error/);
    expect(await thingsIn(other)).toEqual(['0001-a', '0002-b']);
  });
});
