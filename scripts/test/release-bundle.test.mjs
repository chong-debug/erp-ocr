import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const publisher = fileURLToPath(new URL('../../scripts/release-bundle.sh', import.meta.url));

test('release bundle is attached to its Gitea Release', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'release-bundle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[key];
  const run = (command, args, options = {}) =>
    spawnSync(command, args, { cwd: root, env, encoding: 'utf8', ...options });
  const git = (...args) => {
    const result = run('git', args);
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  mkdirSync(join(root, 'deploy/prod'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{\n  "name": "@fixture/app"\n}\n');
  writeFileSync(
    join(root, 'deploy/prod/compose.yml'),
    'services:\n  web:\n    image: ${IMAGE_PREFIX:-registry.example/team}/${PROJECT_NAME}-web:${RELEASE_VERSION}\n',
  );
  writeFileSync(join(root, 'deploy/prod/.env.example'), 'PROJECT_NAME=fixture\nRELEASE_VERSION=<git-tag>\n');
  writeFileSync(join(root, 'deploy/setup.sh'), '#!/bin/sh\nexit 0\n');
  git('init', '-q');
  git('add', '.');
  const commit = run('git', [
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
  ]);
  assert.equal(commit.status, 0, commit.stderr);
  git('tag', 'v1.2.3');
  const remote = join(root, 'origin.git');
  const bare = run('git', ['init', '--bare', '-q', remote]);
  assert.equal(bare.status, 0, bare.stderr);
  git('remote', 'add', 'origin', remote);
  git('push', '-q', 'origin', 'refs/tags/v1.2.3');

  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\n[ "$1" = manifest ] && [ "$2" = inspect ]\n');
  const uploadLog = join(root, 'curl.log');
  const uploaded = join(root, 'uploaded.tar.gz');
  writeFileSync(
    join(bin, 'curl'),
    `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$CURL_LOG"
url=''
output=''
binary=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) output=$2; shift 2 ;;
    -w) shift 2 ;;
    --data-binary) binary=$2; shift 2 ;;
    http*) url=$1; shift ;;
    *) shift ;;
  esac
done
case "$url" in
  */releases/tags/v1.2.3) : > "$output"; printf 404 ;;
  */releases) printf '{"id":42}' ;;
  */releases/42/assets?name=*) cp "\${binary#@}" "$UPLOADED"; printf '{"id":7}' ;;
  *) echo "unexpected URL $url" >&2; exit 2 ;;
esac
`,
  );
  for (const name of ['docker', 'curl']) chmodSync(join(bin, name), 0o755);
  const result = run(
    'sh',
    [
      publisher,
      '--version',
      'v1.2.3',
      '--registry',
      'https://gitea.example',
      '--owner',
      'fixture',
      '--repo',
      'template',
    ],
    {
      env: {
        ...env,
        PATH: `${bin}:${env.PATH}`,
        CURL_LOG: uploadLog,
        UPLOADED: uploaded,
        RELEASE_USER: 'release-bot',
        RELEASE_TOKEN: 'test-token',
      },
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const log = readFileSync(uploadLog, 'utf8');
  assert.match(log, /\/api\/v1\/repos\/fixture\/template\/releases\/tags\/v1\.2\.3/);
  assert.match(log, /\/api\/v1\/repos\/fixture\/template\/releases\/42\/assets\?name=app-deploy-v1\.2\.3\.tar\.gz/);
  assert.doesNotMatch(log, /\/api\/packages\/.*\/generic\//);
  const listing = spawnSync('tar', ['-tzf', uploaded], { encoding: 'utf8' });
  assert.equal(listing.status, 0, listing.stderr);
  assert.match(listing.stdout, /compose.yml/);
});
