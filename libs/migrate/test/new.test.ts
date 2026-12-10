import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkMigrationFolder, MANAGED, newMigration, packageOf, removeMigration, runnerPackage } from '../src';

const A = '0001-2026-10-22';
/** A set's index.ts as the main set's, `imports` and `entries` its migrations'. */
const SET = (imports: string, entries: string) => `import { migrationsOf, type MigrationSet } from '@acme/migrate';
import { Db } from 'mongodb';
${imports}
const MIGRATIONS = migrationsOf({${entries}});

export const MAIN_MIGRATIONS: MigrationSet = { name: 'main', migrations: MIGRATIONS, isEmpty };
`;

/** A package as libs/db: `src/main/migrations/` with its set, and `test/testDb.ts`. */
let root: string;
let folder: string;
let testDb: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'migrations-new-'));
  folder = join(root, 'src', 'main', 'migrations');
  testDb = join(root, 'test', 'testDb.ts');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, 'test'));
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(folder, 'index.ts'), SET('', ''));
  writeFileSync(testDb, '');
});

afterEach(() => rmSync(root, { recursive: true }));

const create = (date = '2026-10-30') => newMigration({ folder, testDb, date });
const read = (path: string) => readFileSync(path, 'utf8');

describe('newMigration', () => {
  it('writes the next migration, its test beside it and its list entry, which pass the check', () => {
    writeFileSync(join(folder, `${A}.ts`), 'export default { up };\n');
    writeFileSync(join(folder, `${A}.test.ts`), '');
    writeFileSync(join(folder, 'index.ts'), SET(`\nimport m0001 from './${A}';\n`, `\n  '${A}': m0001,\n`));

    const name = '0002-2026-10-30';
    expect(create()).toEqual({
      name,
      files: [join(folder, `${name}.ts`), join(folder, `${name}.test.ts`), join(folder, 'index.ts')],
    });
    expect(read(join(folder, 'index.ts'))).toBe(
      SET(
        `\nimport m0001 from './${A}';\nimport m0002 from './${name}';\n`,
        `\n  '${A}': m0001,\n  '${name}': m0002,\n`,
      ),
    );
    const migration = read(join(folder, `${name}.ts`));
    expect(migration).toContain('frozen as they were on 2026-10-30');
    expect(migration).toContain(`import type { Migration, MigrationContext } from '${runnerPackage()}';`);
    expect(migration).toContain('export default { up } satisfies Migration;');
    const test = read(join(folder, `${name}.test.ts`));
    expect(test).toContain("from '../../../test/testDb';");
    expect(test).toContain(`import { ThingNew } from './${name}';`);
    expect(test).toContain("import { MAIN_MIGRATIONS } from './index';");
    expect(test).toContain(`MAIN_MIGRATIONS.migrations.find((m) => m.name === '${name}')`);
    expect(`${migration}${test}`).not.toMatch(/\{\{\w+\}\}/);
    expect(checkMigrationFolder({ folder, forbiddenImports: ['@acme/'], runnerPackage: runnerPackage() })).toEqual([]);
  });

  it('the first: 0001, into an empty list', () => {
    expect(create().name).toBe('0001-2026-10-30');
    const index = read(join(folder, 'index.ts'));
    expect(index).toContain("from 'mongodb';\n\nimport m0001 from './0001-2026-10-30';\n");
    expect(index).toContain("migrationsOf({\n  '0001-2026-10-30': m0001,\n});");
    expect(checkMigrationFolder({ folder, forbiddenImports: ['@acme/'], runnerPackage: runnerPackage() })).toEqual([]);
  });

  it('starts a set: its folder and index.ts, named after the folder above, then lists the migration', () => {
    const audit = join(root, 'src', 'audit-log', 'migrations');
    const { files } = newMigration({ folder: audit, testDb, date: '2026-10-30' });

    expect(files).toEqual([
      join(audit, '0001-2026-10-30.ts'),
      join(audit, '0001-2026-10-30.test.ts'),
      join(audit, 'index.ts'),
    ]);
    const index = read(join(audit, 'index.ts'));
    expect(index).toContain(`import { migrationsOf, type MigrationSet } from '${runnerPackage()}';`);
    // Each managed part under its comment.
    expect(index).toContain(
      `${MANAGED}\nimport m0001 from './0001-2026-10-30';\n\n${MANAGED}\nconst MIGRATIONS = migrationsOf({\n  '0001-2026-10-30': m0001,\n});`,
    );
    expect(index).toContain(
      "export const AUDIT_LOG_MIGRATIONS: MigrationSet = { name: 'audit-log', migrations: MIGRATIONS, isEmpty };",
    );
    expect(read(join(audit, '0001-2026-10-30.test.ts'))).toContain("import { AUDIT_LOG_MIGRATIONS } from './index';");
    expect(checkMigrationFolder({ folder: audit, forbiddenImports: [], runnerPackage: runnerPackage() })).toEqual([]);

    // Taken back, the set is left as the template made it.
    removeMigration({ folder: audit, migration: '1' });
    expect(read(join(audit, 'index.ts'))).toContain(`${MANAGED}\n\n${MANAGED}\nconst MIGRATIONS = migrationsOf({});`);
    expect(read(join(audit, 'index.ts'))).not.toContain('m0001');
  });

  it('starts a set with the key --name gives', () => {
    rmSync(join(folder, 'index.ts'));
    newMigration({ folder, testDb, date: '2026-10-30', setName: 'main' });
    expect(read(join(folder, 'index.ts'))).toContain("export const MAIN_MIGRATIONS: MigrationSet = { name: 'main',");
  });

  it("finds the folder's package, for its test/testDb.ts", () => {
    expect(packageOf(folder)).toBe(root);
  });

  it('refuses, writing nothing: a bad date, no set, no test database', () => {
    expect(() => create('30/10/2026')).toThrow("not a migration's name");
    rmSync(testDb);
    expect(() => create()).toThrow(`${testDb}: no such file`);
    writeFileSync(testDb, '');
    writeFileSync(join(folder, 'index.ts'), 'const MIGRATIONS = [];\n');
    expect(() => create()).toThrow('exports no `const …: MigrationSet`');
    writeFileSync(
      join(folder, 'index.ts'),
      "import { x } from 'y';\nexport const SET: MigrationSet = { migrations: [] };\n",
    );
    expect(() => create()).toThrow('no `migrationsOf({ … })` list found');
    rmSync(join(folder, 'index.ts'));
    expect(() => newMigration({ folder, testDb, date: '2026-10-30', setName: 'Audit Log' })).toThrow(
      '"Audit Log" cannot be a set\'s key',
    );
    expect(existsSync(join(folder, 'index.ts'))).toBe(false);
    expect(existsSync(join(folder, '0001-2026-10-30.ts'))).toBe(false);
    expect(existsSync(join(folder, '0001-2026-10-30.test.ts'))).toBe(false);
  });
});

describe('removeMigration', () => {
  const remove = (migration: string) => removeMigration({ folder, migration });

  it('takes back the last migration, its test and its entry, leaving the set as it was', () => {
    const empty = read(join(folder, 'index.ts'));
    create('2026-10-29');
    const one = read(join(folder, 'index.ts'));
    create();

    expect(remove('0002')).toEqual({
      name: '0002-2026-10-30',
      files: [join(folder, '0002-2026-10-30.ts'), join(folder, '0002-2026-10-30.test.ts'), join(folder, 'index.ts')],
    });
    expect(read(join(folder, 'index.ts'))).toBe(one);
    expect(existsSync(join(folder, '0002-2026-10-30.ts'))).toBe(false);
    expect(existsSync(join(folder, '0002-2026-10-30.test.ts'))).toBe(false);
    expect(checkMigrationFolder({ folder, forbiddenImports: [], runnerPackage: runnerPackage() })).toEqual([]);

    expect(remove('0001-2026-10-29').name).toBe('0001-2026-10-29');
    expect(read(join(folder, 'index.ts'))).toBe(empty);
  });

  it('refuses, changing nothing: any but the last, an empty folder, a list it did not write', () => {
    expect(() => remove('1')).toThrow('no migrations');
    create('2026-10-29');
    create();
    expect(() => remove('1')).toThrow('1: only the last migration, 0002-2026-10-30, can be removed');
    expect(() => remove('0001-2026-10-29')).toThrow('only the last migration');
    writeFileSync(join(folder, 'index.ts'), SET('', ''));
    expect(() => remove('2')).toThrow('does not list 0002-2026-10-30 as the generator does');
    expect(existsSync(join(folder, '0002-2026-10-30.ts'))).toBe(true);
  });
});
