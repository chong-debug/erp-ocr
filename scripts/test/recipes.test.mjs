import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../recipes.mjs', import.meta.url));
const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'template-recipes-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'template');
  const project = join(root, 'project');
  mkdirSync(source);
  mkdirSync(project);

  function git(cwd, ...args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }

  function write(cwd, path, content) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  git(source, 'init', '-q');
  git(source, 'config', 'user.name', 'Recipe Test');
  git(source, 'config', 'user.email', 'recipe@example.invalid');
  write(
    source,
    'recipes/catalog.json',
    JSON.stringify({
      schemaVersion: 1,
      recipes: [
        { id: 'python-rpc', description: 'Minimal Python RPC worker', manifest: 'recipes/python-rpc/recipe.json' },
        { id: 'extra-worker', description: 'Another optional worker', manifest: 'recipes/extra-worker/recipe.json' },
      ],
    }),
  );
  write(
    source,
    'recipes/python-rpc/recipe.json',
    JSON.stringify({
      schemaVersion: 1,
      id: 'python-rpc',
      files: [
        { source: 'recipes/python-rpc/worker.py', target: 'python/app/worker.py' },
        { source: 'recipes/python-rpc/compose.dev.yml', target: 'recipes/python-rpc/compose.dev.yml' },
      ],
      compose: { dev: 'recipes/python-rpc/compose.dev.yml' },
      nodeDependencies: [
        {
          manifest: 'apps/core-server/package.json',
          section: 'dependencies',
          name: 'example-rpc-client',
          version: '^1.2.3',
        },
      ],
    }),
  );
  write(source, 'recipes/python-rpc/worker.py', 'print("baseline worker")\n');
  write(source, 'recipes/python-rpc/compose.dev.yml', '  python-worker:\n    image: example-python-worker\n');
  write(
    source,
    'recipes/extra-worker/recipe.json',
    JSON.stringify({
      schemaVersion: 1,
      id: 'extra-worker',
      files: [
        { source: 'recipes/extra-worker/worker.js', target: 'apps/extra-worker/worker.js' },
        { source: 'recipes/extra-worker/compose.dev.yml', target: 'recipes/extra-worker/compose.dev.yml' },
      ],
      compose: { dev: 'recipes/extra-worker/compose.dev.yml' },
    }),
  );
  write(source, 'recipes/extra-worker/worker.js', 'export const worker = true;\n');
  write(source, 'recipes/extra-worker/compose.dev.yml', '  extra-worker:\n    image: example-extra-worker\n');
  git(source, 'add', '.');
  git(source, 'commit', '-qm', 'Add baseline recipe');
  const baseline = git(source, 'rev-parse', 'HEAD');

  git(project, 'init', '-q');
  git(project, 'remote', 'add', 'origin', 'https://gitea.jig.com.hk/acme/project.git');
  write(
    project,
    '.template/derivation.json',
    JSON.stringify({
      schemaVersion: 1,
      templateUrl: 'https://gitea.example.invalid/jig-software/monorepo-template.git',
      derivedFromCommit: baseline,
    }),
  );
  write(project, '.template/alignment.json', JSON.stringify({ schemaVersion: 1, baselineCommit: baseline }));
  write(
    project,
    'deploy/dev/compose.yml',
    `services:
  api:
    image: example
  # BEGIN OPTIONAL RECIPE SERVICES
  # END OPTIONAL RECIPE SERVICES

networks:
  default: {}
`,
  );
  write(
    project,
    'apps/core-server/package.json',
    JSON.stringify({ name: '@erp-ocr/core-server', version: '0.0.0', dependencies: {} }, null, 2) + '\n',
  );

  function run(...args) {
    return spawnSync(process.execPath, [script, ...args], {
      cwd: project,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
    });
  }

  return { baseline, git, project, run, source, write };
}

function success(result) {
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
}

void test('recipe add reads the accepted baseline and records exact file ownership', (t) => {
  const f = fixture(t);
  f.write(f.source, 'recipes/python-rpc/worker.py', 'print("newer worker")\n');
  f.git(f.source, 'add', '.');
  f.git(f.source, 'commit', '-qm', 'Change recipe after baseline');

  const result = f.run('add', 'python-rpc', '--source', f.source);
  success(result);
  assert.match(result.stdout, /Installed recipe python-rpc/);
  assert.equal(readFileSync(join(f.project, 'python/app/worker.py'), 'utf8'), 'print("baseline worker")\n');
  assert.equal(
    readFileSync(join(f.project, 'apps/core-server/package.json'), 'utf8').includes('example-rpc-client'),
    true,
  );
  const registry = JSON.parse(readFileSync(join(f.project, '.template/recipes.json'), 'utf8'));
  assert.equal(registry.recipes['python-rpc'].sourceCommit, f.baseline);
  assert.match(registry.recipes['python-rpc'].files['python/app/worker.py'], /^[a-f0-9]{64}$/);
  assert.equal(registry.recipes['python-rpc'].nodeDependencies[0].inserted, true);
  const compose = readFileSync(join(f.project, 'deploy/dev/compose.yml'), 'utf8');
  assert.match(compose, /# Optional recipe: python-rpc\n  python-worker:/);
  assert.match(compose, /# BEGIN OPTIONAL RECIPE SERVICES[\s\S]*# END OPTIONAL RECIPE SERVICES/);
  assert.doesNotMatch(result.stdout, /uv sync/);
  assert.doesNotMatch(result.stdout, /Next steps:/);
  assert.match(result.stdout, /Run pnpm install/);

  const listed = f.run('list', '--source', f.source);
  success(listed);
  assert.match(listed.stdout, /\[installed\] python-rpc/);
});

void test('Python RPC recipe installs from a local Git source and wires preview and production', (t) => {
  const f = fixture(t);
  const recipeId = 'python-rpc-worker';
  const manifestPath = `recipes/${recipeId}/recipe.json`;
  const manifest = JSON.parse(readFileSync(join(repositoryRoot, manifestPath), 'utf8'));
  f.write(
    f.source,
    'recipes/catalog.json',
    JSON.stringify({
      schemaVersion: 1,
      recipes: [{ id: recipeId, description: 'Python ZeroMQ and MessagePack worker', manifest: manifestPath }],
    }),
  );
  f.write(f.source, manifestPath, JSON.stringify(manifest));

  for (const file of manifest.files) {
    const source = join(repositoryRoot, file.source);
    f.write(f.source, file.source, readFileSync(source));
  }
  for (const stack of ['preview', 'prod']) {
    f.write(
      f.project,
      `deploy/${stack}/compose.yml`,
      readFileSync(join(repositoryRoot, `deploy/${stack}/compose.yml`)),
    );
  }
  f.write(
    f.project,
    'apps/core-server/package.json',
    readFileSync(join(repositoryRoot, 'apps/core-server/package.json')),
  );
  f.write(f.project, 'package.json', JSON.stringify({ name: 'custom-scope' }));
  const devServicesPath = 'deploy/dev/services.json';
  const baseServices = JSON.parse(readFileSync(join(repositoryRoot, devServicesPath), 'utf8'));
  f.write(f.project, devServicesPath, JSON.stringify(baseServices));

  f.git(f.source, 'add', '.');
  f.git(f.source, 'commit', '-qm', 'Add Python RPC recipe');
  const baseline = f.git(f.source, 'rev-parse', 'HEAD');
  f.write(
    f.project,
    '.template/derivation.json',
    JSON.stringify({
      schemaVersion: 1,
      templateUrl: 'https://gitea.example.invalid/jig-software/monorepo-template.git',
      derivedFromCommit: baseline,
    }),
  );
  f.write(f.project, '.template/alignment.json', JSON.stringify({ schemaVersion: 1, baselineCommit: baseline }));

  const devCompose = join(f.project, 'deploy/dev/compose.yml');
  const originalDevCompose = readFileSync(devCompose);
  const result = f.run('add', recipeId, '--source', f.source);
  success(result);
  const guide = 'docs/development/recipe-setup/python-rpc-worker.md';
  const designGuide = 'docs/development/python-rpc-worker.md';
  assert.ok(result.stdout.includes(`Next steps: ${guide}`));
  const installedGuide = readFileSync(join(f.project, guide), 'utf8');
  assert.equal(
    installedGuide,
    readFileSync(
      join(repositoryRoot, 'recipes/python-rpc-worker/docs/development/recipe-setup/python-rpc-worker.md'),
      'utf8',
    ).replaceAll('@recipe/', '@custom-scope/'),
  );
  const installedDesignGuide = readFileSync(join(f.project, designGuide), 'utf8');
  assert.match(installedDesignGuide, /Python RPC worker design/);
  assert.match(installedDesignGuide, /Extend the RPC methods/);
  assert.match(
    readFileSync(join(f.project, 'python/dev.sh'), 'utf8'),
    /exec uv run --locked --all-packages python -m rpc_worker_app\.dev/,
  );
  assert.equal(
    readFileSync(join(f.project, 'python/apps/rpc-worker/src/rpc_worker_app/bootstrap.py'), 'utf8').includes('zmq.REP'),
    true,
  );
  assert.match(readFileSync(join(f.project, 'python/README.md'), 'utf8'), /Use hyphens in project directory/);
  assert.match(readFileSync(join(f.project, 'python/pyproject.toml'), 'utf8'), /name = "python-workspace"/);
  const pythonAppManifest = readFileSync(join(f.project, 'python/apps/rpc-worker/pyproject.toml'), 'utf8');
  assert.match(pythonAppManifest, /name = "python-rpc-worker"/);
  assert.match(pythonAppManifest, /msgspec>=0\.21,<1/);
  assert.match(readFileSync(join(f.project, 'docs/inventory/python-rpc-worker-inventory.md'), 'utf8'), /^### `add`$/m);
  assert.match(
    readFileSync(join(f.project, 'python/apps/rpc-worker/src/rpc_worker_app/bootstrap.py'), 'utf8'),
    /from \.rpc_protocol import .*\bhandle_request\b/,
  );
  assert.equal(readFileSync(join(f.project, 'python/uv.lock'), 'utf8').includes('pyzmq'), true);
  assert.match(readFileSync(join(f.project, 'apps/python-rpc-worker/Dockerfile'), 'utf8'), /^FROM python:3\.15-slim$/m);
  const client = JSON.parse(readFileSync(join(f.project, 'libs/python-rpc/package.json'), 'utf8'));
  assert.equal(client.name, '@custom-scope/python-rpc');
  assert.match(
    readFileSync(join(f.project, 'libs/python-rpc/test/rpc-client.test.mjs'), 'utf8'),
    /from '@custom-scope\/python-rpc'/,
  );
  assert.equal(client.dependencies.zeromq, '^6.8.0');
  assert.match(result.stdout, /Run pnpm install/);
  assert.match(readFileSync(join(f.project, 'libs/python-rpc/src/index.ts'), 'utf8'), /from 'zeromq'/);
  assert.deepEqual(
    readFileSync(join(f.project, 'apps/core-server/package.json')),
    readFileSync(join(repositoryRoot, 'apps/core-server/package.json')),
  );
  assert.deepEqual(readFileSync(devCompose), originalDevCompose);
  const installedServices = JSON.parse(readFileSync(join(f.project, devServicesPath), 'utf8'));
  assert.deepEqual(installedServices.services, { ...baseServices.services, ...manifest.devServices });
  assert.deepEqual(Object.keys(installedServices.services), [...Object.keys(baseServices.services), 'python-worker']);
  assert.match(result.stdout, /Added host services.*python-worker/);
  for (const stack of ['preview', 'prod']) {
    const compose = readFileSync(join(f.project, `deploy/${stack}/compose.yml`), 'utf8');
    assert.match(compose, /# Optional recipe: python-rpc-worker[\s\S]*python-worker:/);
    assert.match(compose, /APP_VOLUMES_DIR: \/app\/config/);
    assert.match(compose, /\.\/volumes\/python-rpc-worker:\/app\/config:ro/);
    const configPath = join(f.project, `deploy/${stack}/templates/python-rpc-worker/config.json`);
    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')), { socketPath: '/app/volumes/python-rpc.sock' });
  }
  const registry = JSON.parse(readFileSync(join(f.project, '.template/recipes.json'), 'utf8'));
  assert.equal(registry.recipes[recipeId].sourceCommit, baseline);
  assert.equal(registry.recipes[recipeId].postInstall, guide);
  assert.deepEqual(registry.recipes[recipeId].devServices, ['python-worker']);
  assert.equal(registry.recipes[recipeId].files[guide], createHash('sha256').update(installedGuide).digest('hex'));
  assert.equal(
    registry.recipes[recipeId].files[designGuide],
    createHash('sha256').update(installedDesignGuide).digest('hex'),
  );
  success(f.run('list', '--source', f.source));
});

void test('recipe add refuses to overwrite a registered host service', (t) => {
  const f = fixture(t);
  const manifestPath = 'recipes/python-rpc/recipe.json';
  const manifest = JSON.parse(readFileSync(join(f.source, manifestPath), 'utf8'));
  manifest.devServices = { worker: { command: ['sh', 'new-worker.sh'], up: true } };
  f.write(f.source, manifestPath, JSON.stringify(manifest));
  f.git(f.source, 'add', manifestPath);
  f.git(f.source, 'commit', '-qm', 'Declare host service');
  const baseline = f.git(f.source, 'rev-parse', 'HEAD');
  f.write(f.project, '.template/alignment.json', JSON.stringify({ schemaVersion: 1, baselineCommit: baseline }));
  const devServicesPath = 'deploy/dev/services.json';
  const original = JSON.stringify({ setupFiles: [], services: { worker: { command: ['sh', 'existing.sh'] } } });
  f.write(f.project, devServicesPath, original);

  const result = f.run('add', 'python-rpc', '--source', f.source);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /host service worker already exists/);
  assert.equal(readFileSync(join(f.project, devServicesPath), 'utf8'), original);
  assert.equal(existsSync(join(f.project, 'python/app/worker.py')), false);
});

void test('recipe add rejects a post-install guide that is not a declared Markdown destination', (t) => {
  const f = fixture(t);
  const manifestPath = 'recipes/python-rpc/recipe.json';
  const manifest = JSON.parse(readFileSync(join(f.source, manifestPath), 'utf8'));
  manifest.postInstall = 'docs/development/missing.md';
  f.write(f.source, manifestPath, JSON.stringify(manifest));
  f.git(f.source, 'add', manifestPath);
  f.git(f.source, 'commit', '-qm', 'Declare missing guide');
  const baseline = f.git(f.source, 'rev-parse', 'HEAD');
  f.write(f.project, '.template/alignment.json', JSON.stringify({ schemaVersion: 1, baselineCommit: baseline }));

  const result = f.run('add', 'python-rpc', '--source', f.source);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /postInstall.*Markdown destination listed in its files/);
  assert.equal(existsSync(join(f.project, 'python/app/worker.py')), false);
  assert.equal(existsSync(join(f.project, '.template/recipes.json')), false);
});

void test('recipe additions have no remove command and leave project files for Git to revert', (t) => {
  const f = fixture(t);
  success(f.run('add', 'python-rpc', '--source', f.source));
  const remove = f.run('remove', 'python-rpc');
  assert.equal(remove.status, 1);
  assert.match(remove.stderr, /Usage:/);
  assert.equal(readFileSync(join(f.project, 'python/app/worker.py'), 'utf8'), 'print("baseline worker")\n');
});

void test('recipe add refuses conflicts without changing existing files or registry', (t) => {
  const f = fixture(t);
  f.write(f.project, 'python/app/worker.py', 'project-owned\n');
  const result = f.run('add', 'python-rpc', '--source', f.source);
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /conflicts with existing files/);
  assert.equal(readFileSync(join(f.project, 'python/app/worker.py'), 'utf8'), 'project-owned\n');
  assert.equal(
    readFileSync(join(f.project, 'deploy/dev/compose.yml'), 'utf8'),
    `services:\n  api:\n    image: example\n  # BEGIN OPTIONAL RECIPE SERVICES\n  # END OPTIONAL RECIPE SERVICES\n\nnetworks:\n  default: {}\n`,
  );
});

void test('Node dependency conflicts leave recipe files and Compose unchanged', (t) => {
  const f = fixture(t);
  f.write(
    f.project,
    'apps/core-server/package.json',
    JSON.stringify(
      { name: '@erp-ocr/core-server', version: '0.0.0', dependencies: { 'example-rpc-client': '^2.0.0' } },
      null,
      2,
    ) + '\n',
  );
  const compose = readFileSync(join(f.project, 'deploy/dev/compose.yml'), 'utf8');
  const result = f.run('add', 'python-rpc', '--source', f.source);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /already \^2\.0\.0/);
  assert.throws(() => readFileSync(join(f.project, 'python/app/worker.py'), 'utf8'), { code: 'ENOENT' });
  assert.equal(readFileSync(join(f.project, 'deploy/dev/compose.yml'), 'utf8'), compose);
});

void test('recipe add refuses to overwrite edits inside the marked Compose section', (t) => {
  const f = fixture(t);
  success(f.run('add', 'python-rpc', '--source', f.source));
  const composePath = join(f.project, 'deploy/dev/compose.yml');
  const compose = readFileSync(composePath, 'utf8').replace(
    '  # END OPTIONAL RECIPE SERVICES',
    '  # Operator edit\n  # END OPTIONAL RECIPE SERVICES',
  );
  f.write(f.project, 'deploy/dev/compose.yml', compose);

  const result = f.run('add', 'extra-worker', '--source', f.source);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /managed Compose section .* was edited/);
  assert.throws(() => readFileSync(join(f.project, 'apps/extra-worker/worker.js'), 'utf8'), { code: 'ENOENT' });
  assert.equal(readFileSync(composePath, 'utf8'), compose);
});

void test('recipe source URLs with credentials or unencrypted HTTP are rejected', (t) => {
  const f = fixture(t);
  const credential = f.run('list', '--source', 'https://user:secret@gitea.jig.com.hk/template.git');
  assert.equal(credential.status, 1);
  assert.match(credential.stderr, /must not contain credentials/);
  assert.doesNotMatch(credential.stderr, /secret/);
  const plainHttp = f.run('list', '--source', 'http://gitea.jig.com.hk/template.git');
  assert.equal(plainHttp.status, 1);
  assert.match(plainHttp.stderr, /HTTPS\/SSH/);
});
