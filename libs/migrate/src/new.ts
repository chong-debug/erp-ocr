/**
 * Starts a new migration in a set's folder: its file and its test beside it, from the templates (`templates/`), and
 * its entry in the set's list, starting the set's `index.ts` if the folder has none. Node built-ins only, so `node`
 * runs it straight from source (new-cli.ts).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, dirname, join, relative } from 'path';

import { LIST_ENTRY, LIST_IMPORT, MIGRATION_NAME, MIGRATION_SET } from './check.ts';

export interface NewMigration {
  /** The set's folder: its `index.ts` and its migrations. */
  folder: string;
  /** The file the tests open their database with (it exports `openTestDb()`), imported relative to the folder. */
  testDb: string;
  /** The day it is written, `YYYY-MM-DD`. */
  date: string;
  /** For a new set only (no `index.ts` yet): its key. Default: the name of the folder above (`main/migrations`). */
  setName?: string;
}

/** In `index.ts`: the set, `export const NAME: MigrationSet`. */
const SET_EXPORT = /\bexport const (\w+)\s*:\s*MigrationSet\b/;
const SET_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** Above the migrations' imports and above the list in `index.ts`: the parts the scripts keep. */
export const MANAGED = '// Managed by new-migration.sh and remove-migration.sh: do not edit by hand.';

/**
 * Writes the migration that comes next in the folder, its test and its list entry; returns its name and the files it
 * wrote. Throws, writing nothing, when it cannot (with what to fix, for people).
 */
export function newMigration({ folder, testDb, date, setName }: NewMigration) {
  const setPath = join(folder, MIGRATION_SET);
  const newSet = !existsSync(setPath);
  const setSource = newSet ? setTemplate(folder, setName) : readFileSync(setPath, 'utf8');
  const set = SET_EXPORT.exec(setSource)?.[1];
  if (!set) throw new Error(`${setPath}: exports no \`const …: MigrationSet\` for the test to run it from`);
  if (!existsSync(testDb)) throw new Error(`${testDb}: no such file (the tests' database)`);

  const numbers = (existsSync(folder) ? readdirSync(folder) : [])
    .map((file) => MIGRATION_NAME.exec(file.replace(/(\.test)?\.ts$/, '')))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]));
  const number = String(Math.max(0, ...numbers) + 1).padStart(4, '0');
  const name = `${number}-${date}`;
  if (!MIGRATION_NAME.test(name)) throw new Error(`${name}: not a migration's name (is ${date} YYYY-MM-DD?)`);

  let testDbImport = relative(folder, testDb).replace(/\.ts$/, '');
  if (!testDbImport.startsWith('.')) testDbImport = `./${testDbImport}`;
  const values: Record<string, string> = { name, date, set, testDb: testDbImport, runner: runnerPackage() };
  const files = [
    [join(folder, `${name}.ts`), template('migration.ts', values)],
    [join(folder, `${name}.test.ts`), template('migration.test.ts', values)],
  ] as const;
  for (const [path] of files) if (existsSync(path)) throw new Error(`${path}: already there`);
  const list = listed(setSource, name, `m${number}`, setPath);
  mkdirSync(folder, { recursive: true });
  writeFileSync(setPath, list);
  for (const [path, source] of files) writeFileSync(path, source);
  return { name, files: [...files.map(([path]) => path), setPath] };
}

/** The set's `index.ts` with the migration imported after the others and listed last. */
function listed(source: string, name: string, id: string, setPath: string): string {
  const importLine = `import ${id} from './${name}';`;
  const imports = [...source.matchAll(LIST_IMPORT)];
  // After the other migrations' imports; for the first, under the managed comment, or else after every import, as a
  // group of its own.
  const marker = source.indexOf(MANAGED);
  if (imports.length || marker >= 0) {
    const last = imports.at(-1);
    const end = last ? last.index + last[0].length : marker + MANAGED.length;
    source = `${source.slice(0, end)}\n${importLine}${source.slice(end)}`;
  } else {
    const after = [...source.matchAll(/^import\s[^;]*;$/gm)].at(-1);
    if (!after) throw new Error(`${setPath}: no imports found: add ${importLine} by hand`);
    const end = after.index + after[0].length;
    source = `${source.slice(0, end)}\n\n${importLine}${source.slice(end)}`;
  }

  const entry = `'${name}': ${id},`;
  const last = [...source.matchAll(LIST_ENTRY)].at(-1);
  if (last) {
    let at = last.index + last[0].length;
    const comma = source[at] === ',' ? '' : ',';
    if (!comma) at++;
    return `${source.slice(0, at)}${comma}\n  ${entry}${source.slice(at)}`;
  }
  const open = /\bmigrationsOf\(\{/.exec(source);
  const close = open && source.indexOf('})', open.index);
  if (!open || close === null || close < 0)
    throw new Error(`${setPath}: no \`migrationsOf({ … })\` list found: add the entry by hand`);
  const at = open.index + open[0].length;
  return `${source.slice(0, at)}\n  ${entry}\n${source.slice(close)}`;
}

/** A new set's `index.ts`, its key `setName` or the name of the folder above, its export named after it. */
function setTemplate(folder: string, setName = basename(dirname(folder))): string {
  if (!SET_NAME.test(setName))
    throw new Error(`"${setName}" cannot be a set's key (lower-case, kebab-case): name it with --name`);
  const setExport = `${setName.toUpperCase().replaceAll('-', '_')}_MIGRATIONS`;
  return template('index.ts', { setName, setExport, runner: runnerPackage() });
}

/** This package's own name: migrations import the runner's types from it, and the tests the runner. */
export function runnerPackage(): string {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name;
}

/** A file of `templates/` with its `{{key}}`s filled in. */
function template(file: string, values: Record<string, string>): string {
  const source = readFileSync(new URL(`../templates/${file}.template`, import.meta.url), 'utf8');
  return source.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? `{{${key}}}`);
}

/** Where the folder's package is: the nearest folder up with a `package.json`. */
export function packageOf(folder: string): string {
  for (let dir = folder; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    if (dirname(dir) === dir) throw new Error(`${folder}: in no package`);
  }
}
