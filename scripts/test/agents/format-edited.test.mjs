import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('agent formatter delays edits, isolates sessions and rejects paths outside the checkout', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'template-format-hook-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const root = join(scratch, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(scratch, 'queues'));
  const env = { ...process.env, TMPDIR: join(scratch, 'queues') };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const init = spawnSync('git', ['init', '-q'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  copyFileSync(fileURLToPath(new URL('../../../.oxfmtrc.json', import.meta.url)), join(root, '.oxfmtrc.json'));
  symlinkSync(fileURLToPath(new URL('../../../node_modules', import.meta.url)), join(root, 'node_modules'));
  const hook = fileURLToPath(new URL('../../agents/format-edited.mjs', import.meta.url));
  function run(mode, sessionId, input = {}) {
    const result = spawnSync(process.execPath, [hook, '--on', mode], {
      cwd: root,
      env,
      input: JSON.stringify({ cwd: root, sessionId, ...input }),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
  }
  const first = join(root, 'src/first.ts');
  const second = join(root, 'src/second.ts');
  const outside = join(scratch, 'outside.ts');
  const unformatted = 'const value={count:1}\n';
  for (const file of [first, second, outside]) writeFileSync(file, unformatted);

  run('edit', 'first-session', { workdir: 'src', file: 'first.ts' });
  run('edit', 'first-session', { file: outside });
  run('patch', 'second-session', { workdir: 'src', patch: '*** Update File: second.ts\n' });
  assert.equal(readFileSync(first, 'utf8'), unformatted);
  assert.equal(readFileSync(second, 'utf8'), unformatted);

  run('end', 'first-session');
  assert.match(readFileSync(first, 'utf8'), /const value = \{ count: 1 \};/);
  assert.equal(readFileSync(second, 'utf8'), unformatted);
  assert.equal(readFileSync(outside, 'utf8'), unformatted);

  run('command', 'second-session', { command: 'git status' });
  assert.equal(readFileSync(second, 'utf8'), unformatted);
  run('command', 'second-session', { command: 'git add --dry-run src/second.ts' });
  assert.match(readFileSync(second, 'utf8'), /const value = \{ count: 1 \};/);
});
