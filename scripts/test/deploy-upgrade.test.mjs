import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/upgrade.sh', import.meta.url));

function fixture(t, { link = false, unexpected = false, duplicate = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-upgrade-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const live = join(root, 'live');
  const bundle = join(root, 'release');
  const bin = join(root, 'bin');
  for (const dir of [live, bundle, bin]) mkdirSync(dir);
  for (const [name, content] of Object.entries({
    'compose.yml': '# old compose\n',
    '.env': 'PROJECT_NAME=site\nRELEASE_VERSION=v1.0.0\nTZ=UTC\n',
    'compose.override.yml': '# operator override\n',
  }))
    writeFileSync(join(live, name), content);
  copyFileSync(script, join(live, 'upgrade.sh'));
  mkdirSync(join(live, 'volumes/auth-server/keys'), { recursive: true });
  writeFileSync(join(live, 'volumes/auth-server/config.json'), '{"operator":true}\n', { mode: 0o600 });
  writeFileSync(join(live, 'volumes/auth-server/keys/private.pem'), 'private-key');
  writeFileSync(join(live, 'volumes/auth-server/log.txt'), 'keep log');
  writeFileSync(
    join(live, 'backup.sh'),
    `#!/bin/sh
set -eu
echo backup >> "$CALLS"
[ "\${FAIL_BACKUP:-0}" = 0 ] || exit 1
[ "$1" = --out ]
mkdir -p "$2/completed"
echo fixture > "$2/completed/mongo.archive.gz"
echo fixture > "$2/completed/backup.txt"
`,
    { mode: 0o755 },
  );
  for (const [name, content] of Object.entries({
    'compose.yml': '# new compose\n',
    '.env.example': 'PROJECT_NAME=project\nRELEASE_VERSION=v1.2.3\n',
    'README.md': '# new guide\n',
    'RELEASE.md': '# release procedure\n',
    'setup.sh': '# new setup\n',
    'seed-service-key.mjs': '// helper\n',
    'backup.sh': '# new backup\n',
    'restore.sh': '# restore\n',
    'upgrade.sh': '# new upgrade\n',
  }))
    writeFileSync(join(bundle, name), content);
  mkdirSync(join(bundle, 'templates/core-server'), { recursive: true });
  writeFileSync(join(bundle, 'templates/core-server/config.json'), '{"newTemplate":true}\n');
  if (link) symlinkSync('/tmp/outside-upgrade', join(bundle, 'linked.sh'));
  if (unexpected) writeFileSync(join(bundle, '.env'), 'must never replace operator env');
  const archive = join(root, 'release.tar.gz');
  const packed = spawnSync(
    'tar',
    ['-czf', archive, '-C', bundle, ...readdirSync(bundle), ...(duplicate ? ['README.md'] : [])],
    { encoding: 'utf8' },
  );
  assert.equal(packed.status, 0, packed.stderr);
  const calls = join(root, 'calls');
  const scripts = {
    curl: `#!/bin/sh
set -eu
echo curl >> "$CALLS"
echo "curl $*" >> "$CALLS"
while [ "$#" -gt 0 ]; do
  if [ "$1" = --output ]; then cp "$ARCHIVE" "$2"; exit; fi
  shift
done
exit 2
`,
    docker: `#!/bin/sh
set -eu
echo "docker $*" >> "$CALLS"
case " $* " in
  *' config --quiet '*) [ "\${FAIL_CONFIG:-0}" = 0 ] ;;
  *' ps --status running --services '*) printf '%s\\n' "\${RUNNING:-mongo}" ;;
  *) exit 2 ;;
esac
`,
    cp: `#!/bin/sh
set -eu
if [ "\${FAIL_COPY:-0}" = 1 ]; then
  case " $* " in *'/bundle/compose.yml '*) exit 1 ;; esac
fi
exec /bin/cp "$@"
`,
  };
  for (const [name, content] of Object.entries(scripts)) {
    writeFileSync(join(bin, name), content);
    chmodSync(join(bin, name), 0o755);
  }
  return {
    live,
    calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : ''),
    read: (name) => readFileSync(join(live, name), 'utf8'),
    work: () => join(live, 'upgrades', readdirSync(join(live, 'upgrades'))[0]),
    run: (args = [], env = {}) =>
      spawnSync(
        'sh',
        [
          join(live, 'upgrade.sh'),
          '--version',
          'v1.2.3',
          '--registry',
          'https://registry.example',
          '--owner',
          'team',
          '--repo',
          'template',
          '--package',
          'project-deploy',
          '--user',
          'operator',
          ...args,
        ],
        {
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ARCHIVE: archive, CALLS: calls, ...env },
          encoding: 'utf8',
        },
      ),
  };
}

test('upgrade stages and validates a bundle without touching live files or invoking backup', (t) => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(readdirSync(join(f.live, 'upgrades'))[0], /^v1\.2\.3\.[0-9]{8}-[0-9]{6}\.[0-9a-f]{4}$/);
  assert.equal(f.read('compose.yml'), '# old compose\n');
  assert.match(f.read('.env'), /RELEASE_VERSION=v1.0.0/);
  assert.ok(!f.calls().includes('\nbackup\n'));
  assert.match(f.calls(), /team\/template\/releases\/download\/v1\.2\.3\/project-deploy-v1\.2\.3\.tar\.gz/);
  assert.ok(!existsSync(join(f.live, '.upgrade-lock')));
});

test('apply backs up before replacement, snapshots private files and preserves operator state', (t) => {
  const f = fixture(t);
  const result = f.run(['--apply']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(f.calls(), /backup/);
  assert.equal(f.read('compose.yml'), '# new compose\n');
  assert.equal(f.read('.env'), 'PROJECT_NAME=site\nRELEASE_VERSION=v1.2.3\nTZ=UTC\n');
  assert.equal(f.read('compose.override.yml'), '# operator override\n');
  assert.equal(f.read('volumes/auth-server/config.json'), '{"operator":true}\n');
  assert.equal(f.read('volumes/auth-server/log.txt'), 'keep log');
  const previous = join(f.work(), 'previous');
  assert.equal(readFileSync(join(previous, 'compose.yml'), 'utf8'), '# old compose\n');
  assert.equal(readFileSync(join(previous, 'volumes/auth-server/keys/private.pem'), 'utf8'), 'private-key');
  assert.ok(!existsSync(join(previous, 'volumes/auth-server/log.txt')));
  assert.ok(existsSync(join(f.work(), 'database-backups/completed/backup.txt')));
  assert.ok(!/docker .*\b(up|stop|run)\b/.test(f.calls()));
});

for (const { label, env } of [
  { label: 'running application writers', env: { RUNNING: 'mongo\ncore-worker' } },
  { label: 'stopped MongoDB', env: { RUNNING: 'web-client' } },
  { label: 'invalid candidate Compose', env: { FAIL_CONFIG: '1' } },
  { label: 'failed backup', env: { FAIL_BACKUP: '1' } },
]) {
  test(`apply refuses ${label} without replacing live files`, (t) => {
    const f = fixture(t);
    const result = f.run(['--apply'], env);
    assert.notEqual(result.status, 0);
    assert.equal(f.read('compose.yml'), '# old compose\n');
    assert.match(f.read('.env'), /RELEASE_VERSION=v1.0.0/);
  });
}

for (const options of [{ link: true }, { unexpected: true }, { duplicate: true }]) {
  test(`rejects unsafe archive ${JSON.stringify(options)} before backup`, (t) => {
    const f = fixture(t, options);
    const result = f.run(['--apply']);
    assert.notEqual(result.status, 0);
    assert.ok(!f.calls().includes('\nbackup\n'));
    assert.equal(f.read('compose.yml'), '# old compose\n');
  });
}

test('copy failure restores previous files and removes newly introduced files', (t) => {
  const f = fixture(t);
  const result = f.run(['--apply'], { FAIL_COPY: '1' });
  assert.notEqual(result.status, 0);
  assert.equal(f.read('compose.yml'), '# old compose\n');
  assert.match(f.read('.env'), /RELEASE_VERSION=v1.0.0/);
  assert.ok(!existsSync(join(f.live, 'RELEASE.md')));
  assert.ok(existsSync(join(f.work(), 'database-backups/completed/backup.txt')));
});

test('rejects symlink destinations without invoking backup or following them', (t) => {
  const f = fixture(t);
  symlinkSync('/tmp/outside-upgrade', join(f.live, 'templates'));
  const result = f.run(['--apply']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /symlink destination/);
  assert.ok(!f.calls().includes('\nbackup\n'));
});
