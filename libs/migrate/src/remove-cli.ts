/**
 * Takes back the last migration of a set's folder: its file, its test and its list entry. Run straight from source
 * (`node`, which strips the types):
 *
 *   node remove-cli.ts path/to/migrations 0002
 */
import { parseArgs } from 'util';

import { removeMigration } from './remove.ts';

const USAGE = 'Usage: remove-cli.ts MIGRATIONS_DIR NAME|NUMBER   (only the last migration)';

function main(): number {
  let positionals;
  try {
    ({ positionals } = parseArgs({ allowPositionals: true, options: {} }));
  } catch (err) {
    console.error(`${(err as Error).message}\n${USAGE}`);
    return 2;
  }
  if (positionals.length !== 2) {
    console.error(USAGE);
    return 2;
  }
  const [folder, migration] = positionals as [string, string];
  try {
    const { name, files } = removeMigration({ folder, migration });
    console.log(`Removed migration ${name}:\n${files.map((f) => `  ${f}`).join('\n')}`);
    return 0;
  } catch (err) {
    console.error((err as Error).message);
    return 1;
  }
}

process.exitCode = main();
