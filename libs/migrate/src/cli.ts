import { parseArgs } from 'util';

import { Db, MongoClient } from 'mongodb';

import {
  checkMigrated,
  MigrationReport,
  MigrationSet,
  migrationState,
  MigrationStateError,
  refuseNewer,
  runMigrations,
} from './runner';

export const MIGRATE_USAGE = `Usage: migrate COMMAND [--target NAME]
  start           at startup: with migrations pending, run them if autoMigrate is on, else list them and fail
  run [--dry-run] run the pending migrations (dry run: run each, then roll it back)
  status          every migration: when it ran, or pending; and the database's version
Every target, in order, unless --target names one. A target that fails does not stop the others.`;

/** One database and the migrations it takes. */
export interface MigrateTarget {
  /** Labels it in the output; what `--target` selects. */
  name: string;
  databaseURL: string;
  databaseName: string;
  set: MigrationSet;
  /** At `start`, run pending migrations instead of failing. */
  autoMigrate: boolean;
}

export interface MigrateCliOptions {
  targets: readonly MigrateTarget[];
  /** How to run `run` by hand here, for the message when `start` fails. */
  runCommand: string;
  /** Defaults to the console. */
  out?: Output;
}

interface Output {
  info(line: string): void;
  warn(line: string): void;
}

type Command = 'start' | 'run' | 'status';

/**
 * The migrator's commands, against each target in turn. Resolves to the exit code: 0 done, 1 refused or failed (for
 * any target; the others still ran), 2 bad usage.
 */
export async function migrateCli(args: string[], options: MigrateCliOptions): Promise<number> {
  const { out = console } = options;
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean', default: false },
        target: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    out.warn(`${(err as Error).message}\n${MIGRATE_USAGE}`);
    return 2;
  }
  const { positionals, values } = parsed;
  if (values.help) {
    out.info(MIGRATE_USAGE);
    return 0;
  }
  const [command, ...rest] = positionals;
  const dryRun = values['dry-run'];
  if (rest.length || !isCommand(command) || (dryRun && command !== 'run')) {
    out.warn(MIGRATE_USAGE);
    return 2;
  }
  const targets = values.target ? options.targets.filter((t) => t.name === values.target) : options.targets;
  if (!targets.length) {
    const names = options.targets.map((t) => t.name).join(', ') || 'none';
    out.warn(`No target ${values.target ?? ''} (targets: ${names}).\n${MIGRATE_USAGE}`);
    return 2;
  }

  let code = 0;
  for (const target of targets) {
    out.info(`${target.name} (${target.databaseName}):`);
    const indented: Output = { info: (l) => out.info(`  ${l}`), warn: (l) => out.warn(`  ${l}`) };
    let client: MongoClient | undefined;
    try {
      client = await MongoClient.connect(target.databaseURL);
      const db = client.db(target.databaseName);
      code = Math.max(
        code,
        await runCommand(command, db, target, { dryRun, runCommand: options.runCommand }, indented),
      );
    } catch (err) {
      indented.warn(err instanceof MigrationStateError ? err.message : String((err as Error)?.stack ?? err));
      code = 1;
    } finally {
      await client?.close();
    }
  }
  return code;
}

function isCommand(command: string | undefined): command is Command {
  return command === 'start' || command === 'run' || command === 'status';
}

/** One command against one database; throws when refused or failed. */
async function runCommand(
  command: Command,
  db: Db,
  { set, autoMigrate }: MigrateTarget,
  { dryRun, runCommand }: { dryRun: boolean; runCommand: string },
  out: Output,
): Promise<number> {
  const { migrations } = set;
  const print = (name: string, { changed, notes }: MigrationReport) => {
    const counts = Object.entries(changed).map(([what, n]) => `${what}: ${n}`);
    out.info(`${name}: ${counts.length ? counts.join(', ') : 'nothing to change'}${dryRun ? ' (dry run)' : ''}`);
    for (const note of notes) out.warn(`  ${note}`);
  };

  if (command === 'status') {
    const state = await migrationState(db, migrations);
    for (const { name, record } of state.migrations) {
      const ran = record
        ? `${record.baseline ? 'baseline' : 'ran'} ${record.ranAt.toISOString()} (${record.appVersion})`
        : 'PENDING';
      out.info(`${name}  ${ran}`);
    }
    for (const record of state.unknown) out.warn(`${record._id}  ran, but unknown to this release`);
    out.info(`Database version: ${state.version}`);
    return 0;
  }

  if (command === 'start') {
    const state = await migrationState(db, migrations);
    refuseNewer(state);
    if (!state.pending.length) {
      out.info(`Database up to date (version ${state.version}).`);
      return 0;
    }
    if (await set.isEmpty(db)) {
      const { baseline, version } = await checkMigrated(db, set);
      out.info(`Empty database: recorded ${baseline.join(', ')} as a baseline (version ${version}).`);
      return 0;
    }
    if (!autoMigrate) {
      out.warn(`Data migrations pending: ${state.pending.join(', ')} (database at version ${state.version}).`);
      out.warn(`autoMigrate is off: run them with \`${runCommand}\`, then start again.`);
      return 1;
    }
  }

  const ran = await runMigrations(db, migrations, { dryRun, onReport: print });
  if (!ran.length) out.info('No pending migrations.');
  else if (dryRun) out.info(`Dry run: ${ran.length} pending; everything rolled back, nothing recorded.`);
  else
    out.info(`Ran ${ran.length} migration(s); database at version ${(await migrationState(db, migrations)).version}.`);
  return 0;
}
