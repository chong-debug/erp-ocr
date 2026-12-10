/**
 * The migrator: runs the data migrations of every database in volumes/config.json, each with the migration set it
 * names. Everything but `MIGRATION_SETS` is generic (@erp-ocr/migrate).
 *
 *   node dist/index.mjs start             at startup: compose runs it before the servers (autoMigrate decides)
 *   node dist/index.mjs run [--dry-run]   by hand
 *   node dist/index.mjs status
 *   any of them with --target NAME, for one database only
 *   pnpm --filter @erp-ocr/migrator migrate run …   (the image's entrypoint is `node dist/index.mjs`)
 */
import { join } from 'node:path';

import { AUTH_MIGRATIONS, CORE_MIGRATIONS } from '@erp-ocr/db/migrations';
import { migrateCli, MigrationSet } from '@erp-ocr/migrate';

import { readConfig } from './config';

/** The migration sets a target's `migrations` may name, by their `name`. */
const MIGRATION_SETS: readonly MigrationSet[] = [AUTH_MIGRATIONS, CORE_MIGRATIONS];

async function main(): Promise<number> {
  const config = readConfig(
    join(process.env.APP_VOLUMES_DIR || './volumes', 'config.json'),
    MIGRATION_SETS.map((s) => s.name),
  );
  return migrateCli(process.argv.slice(2), {
    targets: config.targets.map(({ migrations, autoMigrate, ...target }) => ({
      ...target,
      set: MIGRATION_SETS.find((s) => s.name === migrations)!,
      autoMigrate: autoMigrate ?? config.autoMigrate,
    })),
    runCommand:
      process.env.NODE_ENV === 'development' && process.env.APP_VOLUMES_DIR
        ? 'scripts/dev.sh run migrate'
        : 'pnpm --filter @erp-ocr/migrator migrate run',
  });
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
