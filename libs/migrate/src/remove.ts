/**
 * Takes back the last migration of a set's folder: its file, its test and its entry in the set's list, as the
 * generator added them. Only the last: the numbers have no gaps, and an earlier one may have run where a later did.
 * Node built-ins only, so `node` runs it straight from source (remove-cli.ts).
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

import { LIST_ENTRY, LIST_IMPORT, MIGRATION_NAME, MIGRATION_SET } from './check.ts';

export interface RemoveMigration {
  /** The set's folder: its `index.ts` and its migrations. */
  folder: string;
  /** The migration to remove, by name (`0002-2026-10-30`) or number (`0002`, `2`): it must be the last. */
  migration: string;
}

/** The folder's migrations, in run order. */
export function migrationNames(folder: string): string[] {
  return readdirSync(folder)
    .map((file) => file.replace(/\.ts$/, ''))
    .filter((name) => MIGRATION_NAME.test(name))
    .sort();
}

/**
 * Removes the folder's last migration, its test and its list entry; returns its name and the files it removed or
 * changed. Throws, changing nothing, when it cannot (with what to fix, for people).
 */
export function removeMigration({ folder, migration }: RemoveMigration) {
  if (!existsSync(folder)) throw new Error(`${folder}: no such folder`);
  const last = migrationNames(folder).at(-1);
  if (!last) throw new Error(`${folder}: no migrations`);
  const asked = /^\d+$/.test(migration) ? Number(migration) : migration;
  if (asked !== last && asked !== Number(last.slice(0, 4)))
    throw new Error(`${migration}: only the last migration, ${last}, can be removed`);

  const setPath = join(folder, MIGRATION_SET);
  if (!existsSync(setPath)) throw new Error(`${setPath}: missing (the set)`);
  const list = unlisted(readFileSync(setPath, 'utf8'), last, setPath);

  const file = join(folder, `${last}.ts`);
  const test = join(folder, `${last}.test.ts`);
  const removed = [file, ...(existsSync(test) ? [test] : [])];
  writeFileSync(setPath, list);
  for (const path of removed) rmSync(path);
  return { name: last, files: [...removed, setPath] };
}

/** The set's `index.ts` without the migration's import and list entry, as it was before the generator added them. */
function unlisted(source: string, name: string, setPath: string): string {
  const entry = [...source.matchAll(LIST_ENTRY)].find((m) => m[1] === name);
  const imported = [...source.matchAll(LIST_IMPORT)].find((m) => m[2] === name);
  if (!entry || !imported || imported[1] !== entry[2])
    throw new Error(`${setPath}: does not list ${name} as the generator does: remove it by hand`);
  return (
    [imported, entry]
      // From the end, so the earlier index stays right; each with the rest of its line.
      .sort((a, b) => b.index - a.index)
      .reduce((text, m) => {
        const start = text.lastIndexOf('\n', m.index) + 1;
        const end = text.indexOf('\n', m.index + m[0].length);
        return text.slice(0, start) + text.slice(end + 1);
      }, source)
      // A list left empty, and the blank line left where the first migration's import was.
      .replace(/migrationsOf\(\{\s*\}\)/, 'migrationsOf({})')
      .replace(/\n{3,}/g, '\n\n')
  );
}
