import { MIGRATION_NAME } from './check';
import { Migration, NamedMigration } from './runner';

/**
 * A set's list from its `index.ts`: each migration's name (its file's) to its default export, in run order. Written
 * by the generator (new-cli.ts); the check holds it to the folder's files. Throws on a name that is not one.
 */
export function migrationsOf(migrations: Record<string, Migration>): NamedMigration[] {
  return Object.entries(migrations).map(([name, migration]) => {
    if (!MIGRATION_NAME.test(name)) throw new Error(`${name}: not a migration's name (NNNN-YYYY-MM-DD)`);
    return { ...migration, name };
  });
}
