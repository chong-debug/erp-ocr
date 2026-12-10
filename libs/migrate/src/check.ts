/**
 * Checks a folder of migrations against the rules for writing them, by reading the files (nothing is imported or run).
 * Node built-ins only, so `node` runs it straight from source (check-cli.ts).
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export interface MigrationFolder {
  /** The migrations, `NNNN-YYYY-MM-DD.ts`, each with its `NNNN-YYYY-MM-DD.test.ts`, and the set's `index.ts`. */
  folder: string;
  /** Package prefixes a migration must not import (e.g. `@acme/`: the monorepo's own, which keep only the latest shapes). */
  forbiddenImports: readonly string[];
  /** The one package a migration may import types from: the runner's, for `Migration` and its context. */
  runnerPackage: string;
}

/** A migration's name (its file's, without `.ts`). */
export const MIGRATION_NAME = /^(\d{4})-(\d{4}-\d{2}-\d{2})$/;
/** The set: its key, what "empty" means, and its list of migrations. */
export const MIGRATION_SET = 'index.ts';
/** In the set: `import m0001 from './0001-…'`, each migration's default export. */
export const LIST_IMPORT = /^import\s+(\w+)\s+from\s*['"]\.\/(\d{4}-[^'"]*?)(?:\.ts)?['"];?$/gm;
/** In the set's list: `'0001-…': m0001`. */
export const LIST_ENTRY = /['"](\d{4}-[^'"]*)['"]\s*:\s*(\w+)/g;
/** `from '…'`, `import '…'`, `import('…')`, `require('…')`. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
/** `import type … from '…'`: erased, so nothing of the package runs. */
const TYPE_IMPORT = /\bimport\s+type\s[^;'"]*\bfrom\s*['"]([^'"]+)['"]/g;
const DEFAULT_EXPORT = /^export\s+default\b/m;

/** The rules a folder breaks, each a line for people; none when it follows them all. */
export function checkMigrationFolder({ folder, forbiddenImports, runnerPackage }: MigrationFolder): string[] {
  const errors: string[] = [];
  if (!existsSync(folder)) return [`${folder}: no such folder`];
  const setPath = join(folder, MIGRATION_SET);
  if (!existsSync(setPath)) errors.push(`${setPath}: missing (the set)`);

  const files = readdirSync(folder)
    .filter((f) => f !== MIGRATION_SET)
    .sort();
  const names: string[] = [];
  const tests = new Set<string>();
  for (const file of files) {
    const test = file.endsWith('.test.ts');
    const name = file.replace(/(\.test)?\.ts$/, '');
    const match = MIGRATION_NAME.exec(name);
    if (!file.endsWith('.ts') || !match) {
      errors.push(`${join(folder, file)}: not named NNNN-YYYY-MM-DD.ts, or .test.ts for its test`);
      continue;
    }
    if (test) {
      tests.add(name);
      continue;
    }
    if (!isDate(match[2]!)) errors.push(`${join(folder, file)}: ${match[2]} is not a date`);
    names.push(name);
  }

  // Numbers: 0001, 0002, … each once.
  names.forEach((name, i) => {
    const number = Number(name.slice(0, 4));
    const previous = i > 0 ? Number(names[i - 1]!.slice(0, 4)) : 0;
    if (number === previous) errors.push(`${folder}: number ${name.slice(0, 4)} is taken twice: renumber yours`);
    else if (number !== previous + 1)
      errors.push(`${folder}: ${name} should be number ${String(previous + 1).padStart(4, '0')} (no gaps)`);
  });

  for (const name of names) {
    const path = join(folder, `${name}.ts`);
    const source = readFileSync(path, 'utf8');
    if (!DEFAULT_EXPORT.test(source)) errors.push(`${path}: no \`export default { up } satisfies Migration\``);

    // Self-contained: nothing relative, nothing of the monorepo; of the runner, only its types (erased, nothing runs).
    const valueImports = [...source.replace(TYPE_IMPORT, '').matchAll(IMPORT)].map((m) => m[1]!);
    const typeImports = [...source.matchAll(TYPE_IMPORT)].map((m) => m[1]!).filter((from) => from !== runnerPackage);
    for (const from of [...valueImports, ...typeImports]) {
      if (from.startsWith('.')) errors.push(`${path}: imports ${from}: copy what it needs instead`);
      else if (from === runnerPackage) errors.push(`${path}: imports ${from}: only its types (\`import type\`)`);
      else if (forbiddenImports.some((prefix) => from.startsWith(prefix)))
        errors.push(`${path}: imports ${from}: copy what it needs instead (the monorepo keeps only the latest shapes)`);
    }
  }

  // The list: exactly the files, in order, each its own file's default export.
  if (existsSync(setPath)) {
    const set = readFileSync(setPath, 'utf8');
    const imported = new Map([...set.matchAll(LIST_IMPORT)].map((m) => [m[1]!, m[2]!]));
    const entries = [...set.matchAll(LIST_ENTRY)].map((m) => ({ name: m[1]!, id: m[2]! }));
    const listed = entries.map((e) => e.name);
    if (listed.join() !== names.join())
      errors.push(
        `${setPath}: lists ${listed.join(', ') || 'none'}; the files, in order, are ${names.join(', ') || 'none'}`,
      );
    for (const { name, id } of entries) {
      if (imported.get(id) !== name) errors.push(`${setPath}: lists ${name} as ${id}, not imported from ./${name}`);
    }
  }

  // A test each, beside it, and no test without its migration.
  for (const name of names) {
    if (!tests.has(name)) errors.push(`${join(folder, `${name}.test.ts`)}: missing (its test)`);
  }
  for (const name of tests) {
    if (!names.includes(name)) errors.push(`${join(folder, `${name}.test.ts`)}: tests no migration`);
  }
  return errors;
}

function isDate(date: string): boolean {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}
