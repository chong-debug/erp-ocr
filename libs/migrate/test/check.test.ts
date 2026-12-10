import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { checkMigrationFolder } from '../src';

const MIGRATION =
  "import type { Migration } from '@acme/migrate';\nimport { Db } from 'mongodb';\nimport { z } from 'zod';\n" +
  'async function up(db: Db) {}\nexport default { up } satisfies Migration;\n';

/**
 * A set's folder: `files` are the migrations (name → source), `tests` the names with a test beside them (default:
 * each), `index` the list's names in order (default: the files'; `null`: no `index.ts`), or `indexSource` the whole
 * of it. Returns the check's errors, with the temporary folder as `<dir>`.
 */
function check({
  files,
  tests = Object.keys(files),
  index = Object.keys(files),
  indexSource,
}: {
  files: Record<string, string>;
  tests?: string[];
  index?: string[] | null;
  indexSource?: string;
}) {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-check-'));
  if (index)
    writeFileSync(
      join(folder, 'index.ts'),
      indexSource ??
        index.map((n, i) => `import m${i} from './${n}';\n`).join('') +
          `const MIGRATIONS = migrationsOf({\n${index.map((n, i) => `  '${n}': m${i},\n`).join('')}});\n`,
    );
  for (const [name, source] of Object.entries(files)) writeFileSync(join(folder, `${name}.ts`), source);
  for (const name of tests) writeFileSync(join(folder, `${name}.test.ts`), '');
  try {
    return checkMigrationFolder({ folder, forbiddenImports: ['@acme/'], runnerPackage: '@acme/migrate' }).map((e) =>
      e.replaceAll(folder, '<dir>'),
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const A = '0001-2026-10-22';
const B = '0002-2026-10-30';

describe('checkMigrationFolder', () => {
  it('passes a folder that follows the rules', () => {
    expect(check({ files: { [A]: MIGRATION, [B]: MIGRATION } })).toEqual([]);
  });

  it('names: number and a real date only; nothing else in the folder', () => {
    expect(
      check({
        files: { [A]: MIGRATION, '0002-2026-02-30': MIGRATION, '0003-2026-10-30-invalid-suffix': MIGRATION },
        tests: [A, '0002-2026-02-30'],
        index: [A, '0002-2026-02-30'],
      }),
    ).toEqual([
      '<dir>/0002-2026-02-30.ts: 2026-02-30 is not a date',
      '<dir>/0003-2026-10-30-invalid-suffix.ts: not named NNNN-YYYY-MM-DD.ts, or .test.ts for its test',
    ]);
    expect(check({ files: { [A]: MIGRATION, helpers: '' }, tests: [A], index: [A] })).toEqual([
      '<dir>/helpers.ts: not named NNNN-YYYY-MM-DD.ts, or .test.ts for its test',
    ]);
  });

  it('numbers: unique, from 0001, no gaps', () => {
    const twice = '0001-2026-10-30';
    expect(check({ files: { [A]: MIGRATION, [twice]: MIGRATION }, index: [twice, A] })).toContain(
      '<dir>: number 0001 is taken twice: renumber yours',
    );
    expect(check({ files: { '0002-2026-10-30': MIGRATION } })).toEqual([
      '<dir>: 0002-2026-10-30 should be number 0001 (no gaps)',
    ]);
  });

  it('index.ts lists exactly the files, in order, each its own import', () => {
    expect(check({ files: { [A]: MIGRATION, [B]: MIGRATION }, index: [B, A] })).toEqual([
      `<dir>/index.ts: lists ${B}, ${A}; the files, in order, are ${A}, ${B}`,
    ]);
    expect(check({ files: { [A]: MIGRATION, [B]: MIGRATION }, index: [A] })).toEqual([
      `<dir>/index.ts: lists ${A}; the files, in order, are ${A}, ${B}`,
    ]);
    const swapped = `import m1 from './${A}';\nimport m2 from './${B}';\nmigrationsOf({ '${A}': m2, '${B}': m1 });\n`;
    expect(check({ files: { [A]: MIGRATION, [B]: MIGRATION }, indexSource: swapped })).toEqual([
      `<dir>/index.ts: lists ${A} as m2, not imported from ./${A}`,
      `<dir>/index.ts: lists ${B} as m1, not imported from ./${B}`,
    ]);
  });

  it('the set: index.ts; each migration: its default export', () => {
    expect(check({ files: { [A]: MIGRATION }, index: null })).toEqual(['<dir>/index.ts: missing (the set)']);
    expect(check({ files: { [A]: 'export async function up() {}\n' } })).toEqual([
      `<dir>/${A}.ts: no \`export default { up } satisfies Migration\``,
    ]);
  });

  it("migrations are self-contained: no relative import, none of the monorepo but the runner's types", () => {
    const source =
      `${MIGRATION}import { x } from '../schema';\nimport type { Example } from '@acme/schema';\n` +
      "import { runMigration } from '@acme/migrate';\nconst y = require('./y');\n";
    expect(check({ files: { [A]: source } })).toEqual([
      `<dir>/${A}.ts: imports ../schema: copy what it needs instead`,
      `<dir>/${A}.ts: imports @acme/migrate: only its types (\`import type\`)`,
      `<dir>/${A}.ts: imports ./y: copy what it needs instead`,
      `<dir>/${A}.ts: imports @acme/schema: copy what it needs instead (the monorepo keeps only the latest shapes)`,
    ]);
  });

  it('every migration has its test beside it, and every test its migration', () => {
    expect(check({ files: { [A]: MIGRATION, [B]: MIGRATION }, tests: [A, '0009-2026-01-01'] })).toEqual([
      `<dir>/${B}.test.ts: missing (its test)`,
      '<dir>/0009-2026-01-01.test.ts: tests no migration',
    ]);
  });

  it('a missing folder', () => {
    expect(checkMigrationFolder({ folder: '/nonexistent', forbiddenImports: [], runnerPackage: '' })).toEqual([
      '/nonexistent: no such folder',
    ]);
  });
});
