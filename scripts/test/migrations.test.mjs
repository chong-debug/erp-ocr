import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('migration shell tools discover an empty set and protect released migrations', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'template-migration-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const runner = join(root, 'libs/migrate');
  mkdirSync(runner, { recursive: true });
  for (const name of ['bin', 'src', 'templates', 'package.json']) {
    cpSync(fileURLToPath(new URL(`../../libs/migrate/${name}`, import.meta.url)), join(runner, name), {
      recursive: true,
    });
  }
  const folder = join(root, 'libs/db/src/core/migrations');
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(root, 'libs/db/test'));
  writeFileSync(join(root, 'libs/db/package.json'), '{"name":"@erp-ocr/db","type":"module"}\n');
  writeFileSync(join(root, 'libs/db/test/testDb.ts'), 'export {};\n');
  cpSync(
    fileURLToPath(new URL('../../libs/db/src/core/migrations/index.ts', import.meta.url)),
    join(folder, 'index.ts'),
  );

  function run(command, args, cwd = root) {
    return spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  }
  function git(...args) {
    const result = run('git', args);
    assert.equal(result.status, 0, result.stderr);
  }
  function tool(name, args = []) {
    return run('bash', [join(runner, 'bin', `${name}.sh`), ...args], folder);
  }
  git('init', '-q');
  for (const name of ['new-migration', 'check-migrations', 'remove-migration']) {
    assert.equal(tool(name, ['--help']).status, 0, name);
  }
  assert.equal(tool('check-migrations').status, 0);

  const generated = tool('new-migration');
  assert.equal(generated.status, 0, generated.stderr);
  const name = /Migration (0001-\d{4}-\d{2}-\d{2})/.exec(generated.stdout)?.[1];
  assert.ok(name, generated.stdout);
  assert.ok(existsSync(join(folder, `${name}.test.ts`)));
  assert.equal(tool('check-migrations').status, 0);
  assert.equal(tool('remove-migration', ['1']).status, 0);
  assert.equal(existsSync(join(folder, `${name}.ts`)), false);
  assert.equal(tool('check-migrations').status, 0);

  assert.equal(tool('new-migration').status, 0);
  git('add', '.');
  git('-c', 'user.name=Template test', '-c', 'user.email=template@example.invalid', 'commit', '-qm', 'Test fixture');
  git('tag', 'v0.1.0');
  const refused = tool('remove-migration', ['1']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /is in a release/);
  assert.ok(existsSync(join(folder, `${name}.ts`)));
});
