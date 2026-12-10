import { ClientSession, Db } from 'mongodb';

export interface MigrationReport {
  /** Documents changed (or that would be, in a dry run), by what was done; nothing changed leaves it empty. */
  changed: Record<string, number>;
  /** For people to review: documents skipped (not in the shape expected) or left as they were. */
  notes: string[];
}

export interface MigrationContext {
  /** The transaction: pass it to every database call. Undefined for a migration without a transaction. */
  session: ClientSession | undefined;
  /** Change nothing, report only. Always false in a transaction, where a dry run is rolled back instead. */
  dryRun: boolean;
}

/** What a migration's file default-exports: `export default { up } satisfies Migration`. */
export interface Migration {
  /** Changes only what is not migrated yet, so it can run again. */
  up(db: Db, context: MigrationContext): Promise<MigrationReport>;
  /**
   * `false` only when it cannot fit in a transaction (too long or too large, or index and collection changes). It
   * then runs as is: it must be safe to resume after a failure, and honour `dryRun` itself.
   */
  transaction?: false;
}

/** A migration of a set's list, named after its file. */
export interface NamedMigration extends Migration {
  /** `NNNN-YYYY-MM-DD`, its file name: its identity, recorded where it ran. Never changed once released. */
  name: string;
}

/** The migrations of one kind of database, in run order, and how to tell such a database has no data yet. */
export interface MigrationSet {
  /** What a migrator target names to take it. */
  name: string;
  migrations: readonly NamedMigration[];
  /** No data yet (a first install, a test): pending migrations are then recorded as a baseline, not run. */
  isEmpty: (db: Db) => Promise<boolean>;
}

/** Where each migration that ran is recorded, by name, in every database migrated. */
export const MIGRATIONS_COLLECTION = '_migrations';

export interface MigrationRecord {
  _id: string;
  ranAt: Date;
  /** The version that ran it (`APP_VERSION`, `dev` outside an image). */
  appVersion: string;
  /** Recorded without running: the database was empty, so there was nothing to migrate. */
  baseline?: true;
}

export interface MigrationState {
  /** Every migration of the list, in order, with its record (null while pending). */
  migrations: { name: string; record: MigrationRecord | null }[];
  /** Names of the list's migrations not run yet, in order. */
  pending: string[];
  /** Recorded in the database but unknown to the list: run by a newer release. */
  unknown: MigrationRecord[];
  /** The database's version: the highest number recorded (3 for `0003-…`), 0 for none. Derived, never stored. */
  version: number;
}

/** Thrown when the database does not match the list: migrations pending, or run by a newer release. */
export class MigrationStateError extends Error {}

const appVersion = () => process.env.APP_VERSION ?? 'dev';
const numberOf = (name: string) => Number(/^(\d+)-/.exec(name)?.[1] ?? 0);

export async function migrationState(db: Db, migrations: readonly NamedMigration[]): Promise<MigrationState> {
  const records = await db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).find().toArray();
  const byName = new Map(records.map((r) => [r._id, r]));
  const known = new Set(migrations.map((m) => m.name));
  const list = migrations.map((m) => ({ name: m.name, record: byName.get(m.name) ?? null }));
  return {
    migrations: list,
    pending: list.filter((m) => !m.record).map((m) => m.name),
    unknown: records.filter((r) => !known.has(r._id)).sort((a, b) => a._id.localeCompare(b._id)),
    version: Math.max(0, ...records.map((r) => numberOf(r._id))),
  };
}

/**
 * Runs one migration and records it: in a transaction unless it opts out, so its changes and its record commit
 * together or not at all. A dry run in a transaction runs for real, then rolls back; one without a transaction gets
 * `dryRun` and must change nothing. Neither records anything.
 */
export async function runMigration(db: Db, migration: NamedMigration, { dryRun }: { dryRun: boolean }) {
  const record = (): MigrationRecord => ({ _id: migration.name, ranAt: new Date(), appVersion: appVersion() });
  if (migration.transaction === false) {
    const report = await migration.up(db, { session: undefined, dryRun });
    if (!dryRun) await db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).insertOne(record());
    return report;
  }
  const session = db.client.startSession();
  try {
    session.startTransaction({ writeConcern: { w: 'majority' } });
    const report = await migration.up(db, { session, dryRun: false });
    if (dryRun) {
      await session.abortTransaction();
    } else {
      await db.collection<MigrationRecord>(MIGRATIONS_COLLECTION).insertOne(record(), { session });
      await session.commitTransaction();
    }
    return report;
  } catch (err) {
    if (session.inTransaction()) await session.abortTransaction();
    throw err;
  } finally {
    await session.endSession();
  }
}

/**
 * Runs the pending migrations in order, stopping at the first that fails (it throws; those before it stay applied
 * and recorded). Refuses a database with migrations of a newer release. In a dry run each reports against the data
 * as it is, without the changes of those before it.
 */
export async function runMigrations(
  db: Db,
  migrations: readonly NamedMigration[],
  { dryRun, onReport }: { dryRun: boolean; onReport?: (name: string, report: MigrationReport) => void },
): Promise<string[]> {
  const state = await migrationState(db, migrations);
  refuseNewer(state);
  // Created outside the transactions: a transaction may only create a collection under conditions of its own.
  await ensureCollection(db);
  for (const name of state.pending) {
    const report = await runMigration(
      db,
      migrations.find((m) => m.name === name)!,
      { dryRun },
    );
    onReport?.(name, report);
  }
  return state.pending;
}

/**
 * The startup guard of a server, and the migrator's first check: throws while the database does not match the
 * set's list. A database `isEmpty` says has no data yet (a first install, a test) has nothing to migrate, so every pending
 * migration is recorded as a baseline instead.
 */
export async function checkMigrated(
  db: Db,
  { migrations, isEmpty }: MigrationSet,
): Promise<{ baseline: string[]; version: number }> {
  const state = await migrationState(db, migrations);
  refuseNewer(state);
  if (!state.pending.length) return { baseline: [], version: state.version };
  if (await isEmpty(db)) {
    await recordBaseline(db, state.pending);
    return { baseline: state.pending, version: Math.max(state.version, ...state.pending.map(numberOf)) };
  }
  throw new MigrationStateError(
    `Data migrations have not run: ${state.pending.join(', ')} (database at version ${state.version}). ` +
      'Run them with the migrator.',
  );
}

/** Throws when the database has migrations the list does not know: a newer release ran them. */
export function refuseNewer(state: MigrationState) {
  if (!state.unknown.length) return;
  const known = state.migrations.at(-1)?.name ?? 'none';
  throw new MigrationStateError(
    `The database has migrations this release does not know: ${state.unknown.map((r) => r._id).join(', ')} ` +
      `(database at version ${state.version}; this release knows up to ${known}). A newer release migrated it: ` +
      'run that release, or restore the backup taken before it migrated.',
  );
}

async function ensureCollection(db: Db) {
  const exists = await db.listCollections({ name: MIGRATIONS_COLLECTION }, { nameOnly: true }).hasNext();
  if (!exists) await db.createCollection(MIGRATIONS_COLLECTION).catch(ignoreDuplicate);
}

/** Another instance recording the same baseline at the same moment is not an error. */
async function recordBaseline(db: Db, names: string[]) {
  const ranAt = new Date();
  await db
    .collection<MigrationRecord>(MIGRATIONS_COLLECTION)
    .insertMany(
      names.map((name) => ({ _id: name, ranAt, appVersion: appVersion(), baseline: true as const })),
      { ordered: false },
    )
    .catch(ignoreDuplicate);
}

function ignoreDuplicate(err: unknown) {
  const e = err as { code?: number; codeName?: string; writeErrors?: { code: number }[] };
  const duplicate =
    e.code === 11000 || e.codeName === 'NamespaceExists' || e.writeErrors?.every((w) => w.code === 11000);
  if (!duplicate) throw err;
}
