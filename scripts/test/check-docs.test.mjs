import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../check-docs.sh', import.meta.url));

test('documentation references use committed sources', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'template-check-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  function git(...args) {
    const result = spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  function write(file, content) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  function check(...args) {
    return spawnSync(entry, args, { cwd: root, env, encoding: 'utf8' });
  }
  git('init', '-q');
  write('README.md', 'See docs/protocol.md.\n');
  git('add', '.');

  await t.test('untracked and ignored local material is not checked', () => {
    write('.gitignore', '.agent-work/\n.user-references/\n');
    write('.agent-work/task.md', 'See .user-references/spec.md.\n');
    write('untracked.md', 'See .agent-work/task.md.\n');
    assert.equal(check().status, 0);
  });

  await t.test('documents, source comments and fixture descriptions fail with locations', () => {
    for (const file of ['docs/bad name.md', 'src/example.ts', 'fixture.json']) {
      write(file, 'First line.\n// See ../.user-references/spec.md and .agent-work/task.md.\n');
      git('add', file);
      const result = check();
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(`${file}:2:`), result.stderr);
      write(file, 'See docs/protocol.md.\n');
      git('add', file);
    }
  });

  await t.test('only named management files, ignore entries and checker definitions are exempt', () => {
    write('AGENTS.md', 'Use .agent-work/README.md and .user-references/.\n');
    write('docs/documentation.md', 'Local folders: .agent-work and .user-references.\n');
    write('.dockerignore', '.agent-work/\n.user-references/\n');
    write('.gitignore', '/.agent-work/**\n/.user-references/**\n');
    write('scripts/check-docs.mjs', 'const folders = [".agent-work", ".user-references"];\n');
    write('scripts/test/check-docs.test.mjs', '// .agent-work/task.md\n');
    git('add', 'AGENTS.md', 'docs/documentation.md', '.gitignore', '.dockerignore', 'scripts');
    assert.equal(check().status, 0);
    for (const file of [
      'AGENTS.md',
      'docs/documentation.md',
      '.gitignore',
      '.dockerignore',
      'apps/example/AGENTS.md',
    ]) {
      write(file, 'See .agent-work/task.md.\n');
      git('add', file);
      assert.equal(check().status, 1, file);
      write(file, 'See docs/protocol.md.\n');
      git('add', file);
    }
  });

  await t.test('staged content is checked independently of unstaged edits, from a subdirectory', () => {
    write('README.md', 'See .user-references/spec.md.\n');
    git('add', 'README.md');
    write('README.md', 'See docs/protocol.md.\n');
    assert.equal(check().status, 0);
    assert.equal(check('--staged').status, 1);
    git('add', 'README.md');
    write('README.md', 'See .agent-work/task.md.\n');
    assert.equal(check().status, 1);
    const result = spawnSync(entry, ['--staged'], {
      cwd: join(root, 'docs'),
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    write('README.md', 'See docs/protocol.md.\n');
  });

  await t.test('renames, staged deletions and binary files are handled', () => {
    write('obsolete.md', 'See .agent-work/task.md.\n');
    git('add', 'obsolete.md');
    git('rm', '-f', 'obsolete.md');
    git('mv', 'README.md', 'renamed.md');
    write('binary.dat', Buffer.from('\0.user-references/spec.md\n'));
    git('add', 'binary.dat');
    assert.equal(check('--staged').status, 0);
    write('renamed.md', 'See .agent-work/task.md.\n');
    git('add', 'renamed.md');
    assert.equal(check('--staged').status, 1);
  });
});
