import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const deploy = fileURLToPath(new URL('../../deploy/', import.meta.url));
const scripts = ['provision-user.sh', 'cleanup-orphan-accounts.sh'];

function fixture(t, bundled = false) {
  const root = mkdtempSync(join(tmpdir(), 'template account wrappers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const script of scripts) cpSync(join(deploy, script), join(root, script));
  for (const stack of bundled ? [''] : ['preview', 'prod']) {
    mkdirSync(join(root, stack), { recursive: true });
    writeFileSync(join(root, stack, 'compose.yml'), 'services: {}\n');
  }
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const capture = join(root, 'docker-call.json');
  writeFileSync(
    join(bin, 'docker'),
    `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync(process.env.CAPTURE, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), stdin: fs.readFileSync(0, 'utf8') }));
process.stdout.write('fixture application output\\n');
process.exit(Number(process.env.CLI_EXIT ?? 0));
`,
  );
  chmodSync(join(bin, 'docker'), 0o755);
  return {
    root,
    capture,
    run: (script, args = [], input = '', status = 0) =>
      spawnSync('bash', [join(root, script), ...args], {
        cwd: tmpdir(),
        encoding: 'utf8',
        input,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CAPTURE: capture, CLI_EXIT: String(status) },
      }),
    read: () => JSON.parse(readFileSync(capture, 'utf8')),
  };
}

const baseArgs = [
  'compose',
  'run',
  '--rm',
  '--no-deps',
  '-T',
  '--interactive',
  '--pull',
  'never',
  '--entrypoint',
  'node',
  'core-server',
];

test('provisioning preserves redirected passwords and literal CLI arguments without publishing ports or starting dependencies', (t) => {
  const f = fixture(t);
  const args = [
    '--username',
    'fixture-user',
    '--name',
    'A name with $literal and * characters',
    '--password-stdin',
    '--request-id',
    '00000000-0000-4000-8000-000000000001',
  ];
  const result = f.run('provision-user.sh', ['preview', ...args], 'fixture-password\n');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(f.read(), {
    cwd: join(f.root, 'preview'),
    args: [...baseArgs, 'dist/provision-user.mjs', ...args],
    stdin: 'fixture-password\n',
  });
  assert.equal(result.stdout, 'fixture application output\n');
  assert.ok(!`${result.stdout}${result.stderr}`.includes('fixture-password'));
});

test('maintenance defaults to preview and forwards selected IDs, acknowledgement and exit status without managing services', (t) => {
  const f = fixture(t);
  const preview = f.run('cleanup-orphan-accounts.sh', ['prod']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.deepEqual(f.read().args, [...baseArgs, 'dist/cleanup-orphan-accounts.mjs']);
  const args = [
    '--delete-account',
    '000000000000000000000001',
    '--delete-account',
    '000000000000000000000002',
    '--operator',
    'Maintenance Operator',
    '--provisioning-stopped',
    '--min-age-hours',
    '48',
  ];
  const failed = f.run('cleanup-orphan-accounts.sh', ['prod', ...args], '', 7);
  assert.equal(failed.status, 7);
  assert.deepEqual(f.read().args, [...baseArgs, 'dist/cleanup-orphan-accounts.mjs', ...args]);
  assert.equal(failed.stdout, 'fixture application output\n');
});

test('both wrappers support release-bundle defaults and explicit stack directories from another working directory', (t) => {
  const f = fixture(t, true);
  for (const script of scripts) {
    const entry = script.replace(/\.sh$/, '.mjs');
    const result = f.run(script, ['--config', '/app/volumes/custom config.json']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(f.read().cwd, f.root);
    assert.deepEqual(f.read().args, [...baseArgs, `dist/${entry}`, '--config', '/app/volumes/custom config.json']);
  }
  const otherStack = join(f.root, 'another stack');
  mkdirSync(otherStack);
  writeFileSync(join(otherStack, 'docker-compose.yml'), 'services: {}\n');
  assert.equal(
    f.run('provision-user.sh', [otherStack, '--auth-subject', 'external', '--name', 'Administrator']).status,
    0,
  );
  assert.equal(f.read().cwd, otherStack);
});

test('help and missing stack errors do not invoke Docker', (t) => {
  const f = fixture(t);
  for (const script of scripts) {
    const help = f.run(script, ['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage:/);
    assert.equal(f.run(script, ['preview', '--help']).status, 0);
    assert.equal(f.run(script).status, 1);
    assert.equal(f.run(script, ['missing-stack']).status, 1);
  }
  assert.ok(!existsSync(f.capture));
});
