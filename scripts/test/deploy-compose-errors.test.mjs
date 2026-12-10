import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

function dockerStub(t, source) {
  const dir = mkdtempSync(join(tmpdir(), 'template-compose-stub-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'docker.log');
  writeFileSync(join(bin, 'docker'), `#!${process.execPath}\n${source}`);
  chmodSync(join(bin, 'docker'), 0o755);
  return {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DOCKER_LOG: log },
    calls: () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean),
    log,
  };
}

test('preview build stops on partial Compose image output and deduplicates successful output', (t) => {
  const stub = dockerStub(
    t,
    `const fs = require('node:fs');\nconst args = process.argv.slice(2);\nfs.appendFileSync(process.env.DOCKER_LOG, args.join(' ') + '\\n');\nif (args[0] !== 'compose') process.exit(0);\nif (process.env.COMPOSE_FAIL === '1') { process.stdout.write('template-web-client:partial\\n'); process.exit(19); }\nprocess.stdout.write('template-web-client:latest\\ntemplate-web-client:latest\\n');\n`,
  );
  const script = join(root, 'deploy/preview/build.sh');
  const failed = spawnSync('sh', [script], {
    env: { ...stub.env, JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN: 'fixture', COMPOSE_FAIL: '1' },
    encoding: 'utf8',
  });
  assert.notEqual(failed.status, 0);
  assert.deepEqual(
    stub.calls().map((call) => call.split(' ')[0]),
    ['compose'],
  );

  writeFileSync(stub.log, '');
  const success = spawnSync('sh', [script, '--', '--progress', 'plain'], {
    env: { ...stub.env, JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN: 'fixture' },
    encoding: 'utf8',
  });
  assert.equal(success.status, 0, success.stderr);
  const calls = stub.calls();
  assert.equal(calls.filter((call) => call.startsWith('buildx build ')).length, 1);
  assert.match(
    calls.find((call) => call.startsWith('buildx build ')),
    /--progress plain/,
  );
});

function restoreFixture(t, services, failConfig = false) {
  const dir = mkdtempSync(join(tmpdir(), 'template-restore-stack-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'compose.yml'), 'services: {}\n');
  const backup = join(dir, 'backup');
  mkdirSync(backup);
  writeFileSync(join(backup, 'mongo.archive.gz'), 'fixture');
  const stub = dockerStub(
    t,
    `const fs = require('node:fs');\nconst args = process.argv.slice(2);\nfs.appendFileSync(process.env.DOCKER_LOG, args.join(' ') + '\\n');\nif (args[0] === 'compose' && args[1] === 'config') { process.stdout.write(process.env.SERVICES); process.exit(process.env.CONFIG_FAIL === '1' ? 20 : 0); }\n`,
  );
  return { backup, dir, stub, env: { ...stub.env, SERVICES: services, CONFIG_FAIL: failConfig ? '1' : '0' } };
}

test('restore aborts when Compose service discovery fails or omits mongo', (t) => {
  for (const fixture of [restoreFixture(t, 'mongo\n', true), restoreFixture(t, 'web\n')]) {
    const result = spawnSync('sh', [join(root, 'deploy/restore.sh'), fixture.dir, fixture.backup, '--yes'], {
      env: fixture.env,
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.deepEqual(
      fixture.stub.calls().map((call) => call.split(' ').slice(0, 3).join(' ')),
      ['compose run --rm', 'compose config --services'],
    );
  }
});

test('restore succeeds with Mongo as the only service and stops other writers when present', (t) => {
  for (const services of ['mongo\n', 'mongo\nweb\n']) {
    const fixture = restoreFixture(t, services);
    const result = spawnSync('sh', [join(root, 'deploy/restore.sh'), fixture.dir, fixture.backup, '--yes'], {
      env: fixture.env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const calls = fixture.stub.calls();
    assert.ok(calls.includes('compose run --rm mongo-replica-init'));
    assert.ok(calls.some((call) => call.startsWith('compose exec -T mongo mongorestore')));
    assert.equal(
      calls.some((call) => call.startsWith('compose stop ')),
      services !== 'mongo\n',
    );
  }
});
