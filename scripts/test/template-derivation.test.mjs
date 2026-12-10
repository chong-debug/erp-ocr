import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const warnScript = fileURLToPath(new URL('../warn-template-derivation.sh', import.meta.url));

test('derivation metadata changes and deletions warn while alignment metadata remains editable', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'template-derivation-guard-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: 'pipe' }).trim();
  const warn = () => spawnSync('bash', [warnScript], { cwd: directory, encoding: 'utf8' });

  git('init', '--initial-branch', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(directory, 'README.md'), 'project\n');
  git('add', 'README.md');
  git('commit', '-m', 'Initial project');

  mkdirSync(join(directory, '.template'));
  const original = JSON.stringify({ derivedFromCommit: 'a'.repeat(40) });
  writeFileSync(join(directory, '.template/derivation.json'), original);
  git('add', '.template/derivation.json');
  assert.equal(warn().status, 0, 'the derivation record can be added after the repository is initialized');
  git('commit', '-m', 'Record template derivation');

  writeFileSync(join(directory, '.template/derivation.json'), JSON.stringify({ derivedFromCommit: 'b'.repeat(40) }));
  git('add', '.template/derivation.json');
  const edit = warn();
  assert.equal(edit.status, 0);
  assert.match(edit.stderr, /staged changes modify \.template\/derivation\.json/);

  git('checkout', 'HEAD', '--', '.template/derivation.json');
  git('rm', '.template/derivation.json');
  const deletion = warn();
  assert.equal(deletion.status, 0);
  assert.match(deletion.stderr, /staged changes modify \.template\/derivation\.json/);

  git('checkout', 'HEAD', '--', '.template/derivation.json');
  writeFileSync(join(directory, '.template/alignment.json'), JSON.stringify({ baselineCommit: 'c'.repeat(40) }));
  git('add', '.template/alignment.json');
  assert.equal(warn().status, 0, 'alignment metadata may be changed without a derivation warning');
  assert.equal(readFileSync(join(directory, '.template/derivation.json'), 'utf8'), original);
});
