/**
 * Checks folders of migrations against the rules for writing them; exits 1 with what each breaks. Run straight from
 * source (`node`, which strips the types):
 *
 *   node check-cli.ts [--forbid PREFIX]... path/to/migrations [more/migrations …]
 *
 * --forbid: package prefixes a migration must not import. Default: this runner's own scope (`@acme/` for
 * `@acme/migrate`): the monorepo's packages, which keep only the latest shapes.
 */
import { parseArgs } from 'util';

import { checkMigrationFolder } from './check.ts';
import { runnerPackage } from './new.ts';

const USAGE = 'Usage: check-cli.ts [--forbid PREFIX]... MIGRATIONS_DIR...';

function main(): number {
  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({
      allowPositionals: true,
      options: { forbid: { type: 'string', multiple: true } },
    }));
  } catch (err) {
    console.error(`${(err as Error).message}\n${USAGE}`);
    return 2;
  }
  if (!positionals.length) {
    console.error(USAGE);
    return 2;
  }
  const runner = runnerPackage();
  const forbiddenImports = values.forbid ?? (runner.startsWith('@') ? [`${runner.split('/')[0]}/`] : []);
  let failed = false;
  for (const folder of positionals) {
    const errors = checkMigrationFolder({ folder, forbiddenImports, runnerPackage: runner });
    for (const error of errors) console.error(error);
    failed ||= errors.length > 0;
  }
  if (failed) console.error('The migrations above break the rules for writing them.');
  return failed ? 1 : 0;
}

process.exitCode = main();
