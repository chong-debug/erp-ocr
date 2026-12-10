/**
 * Starts a new migration, dated today, in a set's folder: its file and its test beside it, from the templates. Run
 * straight from source (`node`, which strips the types):
 *
 *   node new-cli.ts [--test-db FILE] [--name KEY] path/to/migrations
 */
import { join } from 'path';
import { parseArgs } from 'util';

import { newMigration, packageOf } from './new.ts';

const USAGE =
  'Usage: new-cli.ts [--test-db FILE] [--name KEY] MIGRATIONS_DIR\n' +
  "  --test-db: what its test opens the database with (default: test/testDb.ts of the folder's package)\n" +
  "  --name: a new set's key, when the folder has no index.ts yet (default: the name of the folder above)";

function main(): number {
  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({
      allowPositionals: true,
      options: { 'test-db': { type: 'string' }, name: { type: 'string' } },
    }));
  } catch (err) {
    console.error(`${(err as Error).message}\n${USAGE}`);
    return 2;
  }
  if (positionals.length !== 1) {
    console.error(USAGE);
    return 2;
  }
  const [folder] = positionals as [string];
  try {
    const testDb = values['test-db'] ?? join(packageOf(folder), 'test', 'testDb.ts');
    const { name, files } = newMigration({ folder, testDb, date: today(), setName: values.name });
    console.log(`Migration ${name}:\n${files.map((f) => `  ${f}`).join('\n')}`);
    console.log(
      'Next: the TODOs, starting with what it changes and why. Its test fails until a second run changes nothing.',
    );
    return 0;
  } catch (err) {
    console.error((err as Error).message);
    return 1;
  }
}

/** `YYYY-MM-DD`, the local day. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

process.exitCode = main();
