import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const deploy = fileURLToPath(new URL('../../deploy/', import.meta.url));

function fixture(t, { bundled = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'template-deploy setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, 'setup.sh');
  cpSync(join(deploy, 'setup.sh'), script);
  cpSync(join(deploy, 'seed-service-key.mjs'), join(root, 'seed-service-key.mjs'));
  const stacks = bundled ? [''] : ['preview', 'prod'];
  for (const stack of stacks) {
    const target = join(root, stack);
    mkdirSync(target, { recursive: true });
    cpSync(join(deploy, stack || 'prod', 'compose.yml'), join(target, 'compose.yml'));
    cpSync(join(deploy, stack || 'prod', 'templates'), join(target, 'templates'), { recursive: true });
  }
  const bin = join(root, 'bin');
  mkdirSync(bin);
  // Execute setup's container stdin against the disposable volume; no Docker services are started by these tests.
  // The stub skips ownership repair and its key-seeding failure path does not reliably preserve stderr/status.
  writeFileSync(
    join(bin, 'docker'),
    `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (!args.includes('-i')) process.exit(0);
const mount = args[args.indexOf('-v') + 1];
if (args[0] !== 'run' || args[args.indexOf('--network') + 1] !== 'none' || !mount?.endsWith(':/v')) process.exit(2);
const result = spawnSync(process.execPath, [${JSON.stringify(join(deploy, 'seed-service-key.mjs'))}], { cwd: mount.slice(0, -3), encoding: 'utf8' });
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
process.exit(result.status ?? 1);
`,
  );
  chmodSync(join(bin, 'docker'), 0o755);
  const path = (stack, service) => join(root, stack, 'volumes', service, 'config.json');
  const templatePath = (stack, service) => join(root, stack, 'templates', service, 'config.json');
  return {
    run: (stack = '', input = 'fixture-project\n') =>
      spawnSync('sh', [script, ...(stack ? [stack] : [])], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
        input,
        encoding: 'utf8',
      }),
    path,
    templatePath,
    read: (stack, service) => JSON.parse(readFileSync(path(stack, service), 'utf8')),
    write: (stack, service, config) => {
      mkdirSync(dirname(path(stack, service)), { recursive: true });
      writeFileSync(path(stack, service), JSON.stringify(config));
    },
  };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr);
}

test('setup generates private matching keys per stack and preserves them on rerun', (t) => {
  const f = fixture(t);
  const keys = [];
  for (const stack of ['preview', 'prod']) {
    const first = f.run(stack);
    success(first);
    const projectNamePlaceholder = ['{', '{', 'projectName', '}', '}'].join('');
    const templateDatabaseName = JSON.parse(readFileSync(f.templatePath(stack, 'auth-server'), 'utf8')).databaseName;
    const expectedDatabaseName = templateDatabaseName.replace(projectNamePlaceholder, 'fixture-project');
    assert.equal(
      JSON.parse(readFileSync(join(dirname(f.path(stack, 'auth-server')), 'config.json'), 'utf8')).databaseName,
      expectedDatabaseName,
    );
    const key = f.read(stack, 'auth-server').serviceKey;
    assert.match(key, /^[a-f0-9]{64}$/);
    assert.equal(f.read(stack, 'core-server').serviceKey, key);
    assert.ok(!first.stdout.includes(key));
    assert.ok(!first.stderr.includes(key));
    const contents = ['auth-server', 'core-server', 'migrator'].map((service) =>
      readFileSync(f.path(stack, service), 'utf8'),
    );
    success(f.run(stack, 'yes\n'));
    for (const [index, service] of ['auth-server', 'core-server', 'migrator'].entries()) {
      assert.equal(readFileSync(f.path(stack, service), 'utf8'), contents[index]);
      assert.equal(statSync(f.path(stack, service)).mode & 0o777, 0o600);
    }
    keys.push(key);
  }
  assert.notEqual(keys[0], keys[1]);
});

test('setup substitutes unresolved placeholders only in files it creates', (t) => {
  const f = fixture(t);
  const authTemplatePath = f.templatePath('preview', 'auth-server');
  const authTemplate = JSON.parse(readFileSync(authTemplatePath, 'utf8'));
  // Build this at runtime so initialization does not resolve the placeholder in this test source.
  const projectNamePlaceholder = ['{', '{', 'projectName', '}', '}'].join('');
  authTemplate.databaseName = `${projectNamePlaceholder}-auth-preview`;
  writeFileSync(authTemplatePath, `${JSON.stringify(authTemplate, null, 2)}\n`);

  const existing = { databaseName: 'erp-ocr-operator-value' };
  f.write('preview', 'core-server', existing);
  const result = f.run('preview', 'yes\ndemo-app\n');
  success(result);
  assert.match(result.stderr, /may not have been initialized/);
  assert.match(result.stderr, /one-off value for this setup run/);
  assert.equal(f.read('preview', 'auth-server').databaseName, 'demo-app-auth-preview');
  assert.deepEqual(f.read('preview', 'core-server'), {
    ...existing,
    serviceKey: f.read('preview', 'auth-server').serviceKey,
  });
});

test('setup reuses either existing key when completing a partially initialized stack', async (t) => {
  for (const existing of ['auth-server', 'core-server']) {
    await t.test(existing, (t) => {
      const f = fixture(t);
      const key = 'operator-configured-service-key-with-32-characters';
      f.write('preview', existing, { serviceKey: key, operatorSetting: 'preserve' });
      success(f.run('preview', 'yes\nfixture-project\n'));
      for (const service of ['auth-server', 'core-server']) assert.equal(f.read('preview', service).serviceKey, key);
      assert.equal(f.read('preview', existing).operatorSetting, 'preserve');
    });
  }
});

test('setup adds missing keys to older configs while preserving operator values', (t) => {
  const f = fixture(t);
  f.write('preview', 'auth-server', { databaseName: 'operator-auth', nested: { value: true } });
  f.write('preview', 'core-server', { databaseName: 'operator-core', port: 9999 });
  success(f.run('preview', 'yes\nfixture-project\n'));
  assert.equal(f.read('preview', 'auth-server').serviceKey, f.read('preview', 'core-server').serviceKey);
  assert.deepEqual(f.read('preview', 'auth-server').nested, { value: true });
  assert.equal(f.read('preview', 'core-server').port, 9999);
  assert.equal(f.read('preview', 'core-server').databaseName, 'operator-core');
});

test('setup rejects conflicting keys without replacing either config or exposing keys', (t) => {
  const f = fixture(t);
  const auth = { serviceKey: 'a'.repeat(64) };
  const core = { serviceKey: 'b'.repeat(64) };
  f.write('prod', 'auth-server', auth);
  f.write('prod', 'core-server', core);
  f.write('prod', 'migrator', {});
  const result = f.run('prod', 'yes\n');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /service keys differ/);
  assert.deepEqual(f.read('prod', 'auth-server'), auth);
  assert.deepEqual(f.read('prod', 'core-server'), core);
  for (const key of [auth.serviceKey, core.serviceKey]) assert.ok(!`${result.stdout}${result.stderr}`.includes(key));
});

test('setup rejects invalid configured keys before seeding either config', async (t) => {
  for (const serviceKey of ['short', null, 42]) {
    await t.test(JSON.stringify(serviceKey), (t) => {
      const f = fixture(t);
      f.write('preview', 'auth-server', {});
      f.write('preview', 'core-server', { serviceKey });
      f.write('preview', 'migrator', {});
      const result = f.run('preview', 'yes\n');
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /must contain at least 32 characters/);
      assert.deepEqual(f.read('preview', 'auth-server'), {});
      assert.deepEqual(f.read('preview', 'core-server'), { serviceKey });
    });
  }
});

test('setup works without arguments in a release bundle and exposes help', (t) => {
  const f = fixture(t, { bundled: true });
  success(f.run());
  assert.match(f.read('', 'auth-server').serviceKey, /^[a-f0-9]{64}$/);
  assert.equal(f.read('', 'auth-server').serviceKey, f.read('', 'core-server').serviceKey);
  const help = f.run('--help');
  success(help);
  assert.match(help.stdout, /Usage:/);
});

test('setup asks before changing ownership in an existing volumes directory', (t) => {
  const f = fixture(t);
  mkdirSync(join(dirname(f.path('preview', 'auth-server')), '..'), { recursive: true });
  const declined = f.run('preview', 'no\n');
  assert.notEqual(declined.status, 0);
  assert.match(declined.stderr, /will change ownership .* to 1000:1000/);
  assert.match(declined.stderr, /Setup cancelled/);
  assert.equal(declined.stderr.includes('one-off value for this setup run'), false);

  const accepted = f.run('preview', 'yes\nfixture-project\n');
  success(accepted);
});

test('release bundles include helpers and account wrappers from the tag rather than the working tree', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'template-deploy-bundle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[key];
  const run = (command, args) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
  const git = (...args) => success(run('git', args));
  const prod = join(root, 'deploy', 'prod');
  mkdirSync(prod, { recursive: true });
  cpSync(join(deploy, 'prod', 'compose.yml'), join(prod, 'compose.yml'));
  cpSync(join(deploy, 'prod', 'templates'), join(prod, 'templates'), { recursive: true });
  for (const document of ['README.md', 'RELEASE.md']) cpSync(join(deploy, 'prod', document), join(prod, document));
  writeFileSync(join(prod, '.env.example'), 'PROJECT_NAME=bundle-fixture\nRELEASE_VERSION=<git-tag>\n');
  for (const script of [
    'setup.sh',
    'seed-service-key.mjs',
    'provision-user.sh',
    'cleanup-orphan-accounts.sh',
    'upgrade.sh',
  ])
    cpSync(join(deploy, script), join(root, 'deploy', script));
  const helper = readFileSync(join(root, 'deploy', 'seed-service-key.mjs'), 'utf8');
  git('init', '-q');
  git('add', '.');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-qm',
    'Fixture.',
  );
  git('tag', 'v0.0.1');
  git('remote', 'add', 'origin', '.');
  writeFileSync(
    join(root, 'deploy', 'seed-service-key.mjs'),
    "throw new Error('Do not package working-tree helpers');\n",
  );
  for (const script of ['provision-user.sh', 'cleanup-orphan-accounts.sh', 'upgrade.sh']) {
    writeFileSync(join(root, 'deploy', script), '#!/usr/bin/env bash\nexit 99\n');
  }
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), '#!/usr/bin/env bash\n[ "$1" = manifest ] && [ "$2" = inspect ]\n', {
    mode: 0o755,
  });
  env.PATH = `${bin}:${env.PATH}`;
  const out = join(root, 'out');
  const result = run('bash', [
    join(deploy, '..', 'scripts', 'release-bundle.sh'),
    '--version',
    'v0.0.1',
    '--registry',
    'registry.example',
    '--owner',
    'fixture',
    '--package',
    'fixture-deploy',
    '--out',
    out,
    '--no-upload',
  ]);
  success(result);
  const archive = join(out, 'fixture-deploy-v0.0.1.tar.gz');
  const extracted = run('tar', ['-xOzf', archive, 'seed-service-key.mjs']);
  success(extracted);
  assert.equal(extracted.stdout, helper);
  const setup = run('tar', ['-xOzf', archive, 'setup.sh']);
  success(setup);
  assert.match(setup.stdout, /seed-service-key\.mjs/);
  for (const script of [
    'provision-user.sh',
    'cleanup-orphan-accounts.sh',
    'upgrade.sh',
    'prod/README.md',
    'prod/RELEASE.md',
  ]) {
    const name = script.split('/').at(-1);
    const bundled = run('tar', ['-xOzf', archive, name]);
    success(bundled);
    assert.equal(bundled.stdout, readFileSync(join(deploy, script), 'utf8'));
  }
});
