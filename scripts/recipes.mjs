#!/usr/bin/env node
// List and add optional recipe files from the accepted template baseline.
// Requirements: Node, Git and a derived project with .template/derivation.json and alignment.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { validateRegistry, validateServices } from './dev-services.mjs';

const RECIPE_ROOT = 'recipes';
const CATALOG_PATH = `${RECIPE_ROOT}/catalog.json`;
const REGISTRY_PATH = '.template/recipes.json';
const DEV_SERVICES_PATH = 'deploy/dev/services.json';
const COMPOSE_MARKERS = {
  start: '  # BEGIN OPTIONAL RECIPE SERVICES',
  end: '  # END OPTIONAL RECIPE SERVICES',
};
const DEPENDENCY_SECTIONS = new Set(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']);
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const HEX_PATTERN = /^[a-f0-9]{40,64}$/;
const RECIPE_SCOPE_PREFIX = '@recipe/';
const HELP = `Manage optional template recipes.

Usage:
  node scripts/recipes.mjs list [--source PATH_OR_URL]
  node scripts/recipes.mjs add RECIPE_ID [--source PATH_OR_URL]

The source defaults to the template recorded in .template/derivation.json and the accepted baseline in
.template/alignment.json. --source overrides it for this command only; it accepts a local checkout path or an
HTTPS/SSH repository URL. Git uses the configured credential helper or interactive prompt. Never put credentials
in a URL. Recipes are installed at the baseline commit and are not updated by template alignment.

Commit before adding a recipe. The command does not provide an automatic undo operation; use Git to revert an addition.
After adding, install changed Node dependencies with pnpm and Python dependencies with uv explicitly.
`;

function fail(message) {
  throw new Error(message);
}

function parseJson(file, description) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`cannot read ${description} at ${file}: ${error.message}`);
  }
}

function projectMetadata(root) {
  const derivation = parseJson(join(root, '.template/derivation.json'), 'template derivation metadata');
  const alignment = parseJson(join(root, '.template/alignment.json'), 'template alignment metadata');
  if (typeof derivation.templateUrl !== 'string' || !derivation.templateUrl)
    fail('templateUrl is missing from derivation metadata');
  if (!HEX_PATTERN.test(alignment.baselineCommit ?? ''))
    fail('alignment baselineCommit must be a full Git commit hash');
  return { derivation, baseline: alignment.baselineCommit };
}

function parseRemote(value) {
  if (value.startsWith('git@')) {
    const match = /^git@([^:]+):(.+)$/.exec(value);
    return match ? { host: match[1], path: match[2], transport: 'ssh' } : undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'ssh:') {
      if (url.password || (url.protocol === 'https:' && url.username))
        fail('repository URLs must not contain credentials');
      if (url.search || url.hash) fail('repository URLs must not contain query strings or fragments');
      return {
        host: url.hostname,
        path: url.pathname.replace(/^\//, ''),
        transport: url.protocol === 'https:' ? 'https' : 'ssh',
      };
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('credentials')) throw error;
  }
  return undefined;
}

function git(args, { cwd, env = process.env, capture = false } = {}) {
  const result = spawnSync('git', args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) return { status: 1, stderr: result.error.message, stdout: '' };
  return { status: result.status ?? 1, stderr: result.stderr ?? '', stdout: result.stdout ?? '' };
}

function canonicalSources(root, derivation, sourceOverride) {
  if (sourceOverride) {
    const parsed = parseRemote(sourceOverride);
    if (parsed) return [{ value: sourceOverride, transport: parsed.transport, explicit: true }];
    if (/^[a-z][a-z0-9+.-]*:/i.test(sourceOverride)) {
      fail('--source must be a local path or an HTTPS/SSH repository URL');
    }
    const local = resolve(root, sourceOverride);
    const checkout = existsSync(join(local, '.git'));
    const bareRepository = existsSync(join(local, 'HEAD')) && existsSync(join(local, 'objects'));
    if (!existsSync(local) || (!checkout && !bareRepository))
      fail(`local recipe source is not a Git repository: ${local}`);
    return [{ value: local, transport: 'local', explicit: true }];
  }

  const canonical = parseRemote(derivation.templateUrl);
  if (!canonical) fail('recorded templateUrl must use HTTPS or SSH');
  const originResult = git(['remote', 'get-url', 'origin'], { cwd: root, capture: true });
  const origin = originResult.status === 0 ? parseRemote(originResult.stdout.trim()) : undefined;
  const preferOrigin = origin?.host === canonical.host;
  const transport = preferOrigin ? origin.transport : canonical.transport;
  const urlFor = (kind) =>
    kind === 'https' ? `https://${canonical.host}/${canonical.path}` : `ssh://git@${canonical.host}/${canonical.path}`;
  return [transport, transport === 'https' ? 'ssh' : 'https'].map((kind) => ({ value: urlFor(kind), transport: kind }));
}

function fetchBaseline(root, sources, baseline) {
  const temp = mkdtempSync(join(tmpdir(), 'template-recipes-'));
  const bare = join(temp, 'source.git');
  const worktree = join(temp, 'worktree');
  const errors = [];
  let hostKeyFailure = false;
  try {
    const init = git(['init', '--bare', '--quiet', bare], { capture: true });
    if (init.status !== 0) fail(`cannot create temporary recipe source: ${init.stderr.trim()}`);
    for (const source of sources) {
      const fetched = git(['--git-dir', bare, 'fetch', '--no-tags', source.value, baseline], {
        cwd: root,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '1' },
        capture: true,
      });
      if (fetched.status === 0) {
        const checkout = git(['--git-dir', bare, 'worktree', 'add', '--detach', worktree, baseline], { capture: true });
        if (checkout.status !== 0) fail(`cannot check out recipe baseline ${baseline}: ${checkout.stderr.trim()}`);
        return { temp, worktree };
      }
      const detail = fetched.stderr.trim();
      errors.push(`${source.transport}: ${detail || 'Git could not fetch the baseline commit'}`);
      if (/host key verification failed/i.test(detail)) {
        hostKeyFailure = true;
        break;
      }
      if (source.explicit || source.transport === 'local') break;
    }
    if (hostKeyFailure)
      fail(
        `SSH host-key verification failed. Check the host key in known_hosts before retrying. ${errors.join(' | ')}`,
      );
    fail(
      `cannot fetch template baseline ${baseline}. ${errors.join(' | ')}. Configure Git authentication or run again with --source PATH_OR_URL.`,
    );
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

function safeRelativePath(value, description) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.includes('\0') ||
    value.includes('\\') ||
    value.startsWith('/') ||
    isAbsolute(value) ||
    value.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    fail(`${description} must be a safe repository-relative path`);
  }
  return value;
}

function safeRecipePath(value, id, description) {
  const path = safeRelativePath(value, description);
  if (!path.startsWith(`${RECIPE_ROOT}/${id}/`)) fail(`${description} must be under ${RECIPE_ROOT}/${id}/`);
  return path;
}

function validatePostInstall(value, id, hasTarget) {
  const target = safeRelativePath(value, `postInstall for ${id}`);
  if (!target.endsWith('.md') || !hasTarget(target))
    fail(`postInstall for ${id} must name a Markdown destination listed in its files`);
  return target;
}

function loadCatalog(worktree) {
  const catalogPath = join(worktree, CATALOG_PATH);
  if (!existsSync(catalogPath) || !lstatSync(catalogPath).isFile()) fail('recipe catalog is missing or not regular');
  const catalog = parseJson(catalogPath, 'recipe catalog');
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.recipes)) fail('recipe catalog has an unsupported format');
  const ids = new Set();
  for (const recipe of catalog.recipes) {
    if (!ID_PATTERN.test(recipe.id ?? '') || ids.has(recipe.id))
      fail('recipe catalog contains an invalid or duplicate ID');
    ids.add(recipe.id);
    safeRecipePath(recipe.manifest, recipe.id, `manifest path for ${recipe.id}`);
    if (typeof recipe.description !== 'string' || !recipe.description.trim())
      fail(`recipe ${recipe.id} needs a description`);
  }
  return catalog.recipes;
}

function readManifest(worktree, entry) {
  const manifestName = safeRecipePath(entry.manifest, entry.id, `manifest path for ${entry.id}`);
  const manifestPath = join(worktree, manifestName);
  if (!existsSync(manifestPath) || !lstatSync(manifestPath).isFile())
    fail(`recipe manifest is missing or not regular: ${entry.manifest}`);
  const manifest = parseJson(manifestPath, `recipe manifest for ${entry.id}`);
  if (manifest.schemaVersion !== 1 || manifest.id !== entry.id || !Array.isArray(manifest.files)) {
    fail(`recipe manifest for ${entry.id} has an unsupported format`);
  }
  const files = manifest.files.map((file) => ({
    source: safeRecipePath(file.source, entry.id, `source path in ${entry.id}`),
    target: safeRelativePath(file.target, `target path in ${entry.id}`),
    projectScope: file.projectScope,
  }));
  if (files.length === 0) fail(`recipe ${entry.id} must declare at least one file`);
  const targets = new Set();
  for (const file of files) {
    if (file.projectScope !== undefined && typeof file.projectScope !== 'boolean')
      fail(`projectScope for ${file.target} must be a boolean`);
    if (targets.has(file.target)) fail(`recipe ${entry.id} declares target ${file.target} more than once`);
    targets.add(file.target);
    const sourcePath = join(worktree, file.source);
    if (
      !existsSync(sourcePath) ||
      !lstatSync(sourcePath).isFile() ||
      !realpathSync(sourcePath).startsWith(`${realpathSync(worktree)}${sep}`)
    )
      fail(`recipe source file is missing or not regular: ${file.source}`);
  }
  const compose = manifest.compose ?? {};
  if (typeof compose !== 'object' || compose === null || Array.isArray(compose)) {
    fail(`recipe ${entry.id} compose must map stack names to installed fragment paths`);
  }
  for (const [stack, fragment] of Object.entries(compose)) {
    if (!['dev', 'preview', 'prod'].includes(stack))
      fail(`recipe ${entry.id} names unsupported Compose stack ${stack}`);
    const target = safeRelativePath(fragment, `Compose fragment target for ${entry.id}/${stack}`);
    if (!targets.has(target)) fail(`Compose fragment ${target} must also be listed in ${entry.id}'s files`);
  }
  const postInstall =
    manifest.postInstall === undefined
      ? undefined
      : validatePostInstall(manifest.postInstall, entry.id, (target) => targets.has(target));
  const devServices = validateServices(manifest.devServices === undefined ? {} : manifest.devServices);
  const nodeDependencies = manifest.nodeDependencies ?? [];
  if (!Array.isArray(nodeDependencies)) fail(`recipe ${entry.id} nodeDependencies must be an array`);
  const dependencyKeys = new Set();
  for (const dependency of nodeDependencies) {
    if (!dependency || typeof dependency !== 'object' || Array.isArray(dependency))
      fail(`recipe ${entry.id} has an invalid Node dependency declaration`);
    const packageManifest = safeRelativePath(dependency.manifest, `Node package manifest for ${entry.id}`);
    if (!packageManifest.endsWith('/package.json'))
      fail(`Node dependency target for ${entry.id} must be a package.json file`);
    if (!DEPENDENCY_SECTIONS.has(dependency.section))
      fail(
        `Node dependency section for ${entry.id} must be dependencies, devDependencies, optionalDependencies or peerDependencies`,
      );
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(dependency.name ?? ''))
      fail(`Node dependency name in ${entry.id} is invalid`);
    if (typeof dependency.version !== 'string' || !dependency.version.trim())
      fail(`Node dependency ${dependency.name} in ${entry.id} needs a version specifier`);
    const key = `${packageManifest}:${dependency.name}`;
    if (dependencyKeys.has(key)) fail(`recipe ${entry.id} declares Node dependency ${dependency.name} more than once`);
    dependencyKeys.add(key);
  }
  return { files, compose, nodeDependencies, postInstall, devServices };
}

function installedScopePrefix(root) {
  const { name } = parseJson(join(root, 'package.json'), 'project package manifest');
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(name))
    fail('the project package name must be an unscoped name to substitute the recipe scope');
  return `@${name}/`;
}

function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

function readRegistry(root) {
  const path = join(root, REGISTRY_PATH);
  if (!existsSync(path)) return { schemaVersion: 1, recipes: {}, composeHashes: {} };
  const registry = parseJson(path, 'installed recipe registry');
  if (
    registry.schemaVersion !== 1 ||
    !registry.recipes ||
    typeof registry.recipes !== 'object' ||
    Array.isArray(registry.recipes)
  ) {
    fail('installed recipe registry has an unsupported format');
  }
  registry.composeHashes ??= {};
  if (typeof registry.composeHashes !== 'object' || Array.isArray(registry.composeHashes))
    fail('installed recipe Compose hashes are invalid');
  for (const [stack, digest] of Object.entries(registry.composeHashes)) {
    if (!['dev', 'preview', 'prod'].includes(stack) || !/^[a-f0-9]{64}$/.test(digest))
      fail(`installed Compose hash is invalid: ${stack}`);
  }
  for (const [id, record] of Object.entries(registry.recipes)) {
    if (
      !ID_PATTERN.test(id) ||
      !record ||
      typeof record !== 'object' ||
      !HEX_PATTERN.test(record.sourceCommit ?? '') ||
      !record.files ||
      typeof record.files !== 'object' ||
      Array.isArray(record.files)
    )
      fail(`installed recipe record is invalid: ${id}`);
    for (const [target, digest] of Object.entries(record.files)) {
      safeRelativePath(target, `installed target for ${id}`);
      if (!/^[a-f0-9]{64}$/.test(digest)) fail(`installed recipe file hash is invalid: ${id}/${target}`);
    }
    if (record.postInstall !== undefined)
      validatePostInstall(record.postInstall, id, (target) => Object.hasOwn(record.files, target));
    if (record.compose !== undefined) {
      if (typeof record.compose !== 'object' || record.compose === null || Array.isArray(record.compose))
        fail(`installed recipe Compose wiring is invalid: ${id}`);
      for (const [stack, target] of Object.entries(record.compose)) {
        if (!['dev', 'preview', 'prod'].includes(stack) || typeof target !== 'string' || !record.files[target])
          fail(`installed recipe Compose target is invalid: ${id}/${stack}`);
      }
    }
    if (record.nodeDependencies !== undefined && !Array.isArray(record.nodeDependencies))
      fail(`installed Node dependencies are invalid: ${id}`);
    for (const dependency of record.nodeDependencies ?? []) {
      if (
        !dependency ||
        typeof dependency !== 'object' ||
        !DEPENDENCY_SECTIONS.has(dependency.section) ||
        typeof dependency.manifest !== 'string' ||
        typeof dependency.name !== 'string' ||
        typeof dependency.version !== 'string' ||
        typeof dependency.inserted !== 'boolean'
      )
        fail(`installed Node dependency is invalid: ${id}`);
    }
  }
  return registry;
}

function targetPath(root, target) {
  const full = resolve(root, target);
  if (full !== root && !full.startsWith(`${root}${sep}`)) fail(`target escapes the project: ${target}`);
  let parent = dirname(full);
  while (parent !== root && parent.startsWith(`${root}${sep}`)) {
    if (existsSync(parent) && !realpathSync(parent).startsWith(`${realpathSync(root)}${sep}`)) {
      fail(`target parent escapes the project through a symbolic link: ${target}`);
    }
    parent = dirname(parent);
  }
  return full;
}

function writeJson(root, registry) {
  const file = targetPath(root, REGISTRY_PATH);
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  writeFileSync(temp, `${JSON.stringify(registry, null, 2)}\n`, { flag: 'wx' });
  renameSync(temp, file);
}

function composeRegion(content, stack, expectedHash) {
  const startIndex = content.indexOf(COMPOSE_MARKERS.start);
  const endIndex = content.indexOf(COMPOSE_MARKERS.end);
  if (
    startIndex < 0 ||
    endIndex < 0 ||
    content.indexOf(COMPOSE_MARKERS.start, startIndex + 1) >= 0 ||
    content.indexOf(COMPOSE_MARKERS.end, endIndex + 1) >= 0 ||
    endIndex < startIndex
  ) {
    fail(`deploy/${stack}/compose.yml must contain exactly one marked optional recipe section`);
  }
  const regionStart = content.indexOf('\n', startIndex) + 1;
  if (regionStart === 0 || content.slice(regionStart, endIndex).includes(COMPOSE_MARKERS.start))
    fail(`marked optional recipe section in deploy/${stack}/compose.yml is malformed`);
  const region = content.slice(regionStart, endIndex);
  if (expectedHash) {
    if (hash(region) !== expectedHash)
      fail(`managed Compose section in deploy/${stack}/compose.yml was edited; review it before adding another recipe`);
  } else if (region.trim()) {
    fail(`unowned content exists in the optional recipe section of deploy/${stack}/compose.yml`);
  }
  return { startIndex, regionStart, endIndex, region };
}

function validateComposeFragment(text, id, stack) {
  if (typeof text !== 'string' || !text.trim()) fail(`recipe ${id} has an empty Compose fragment for ${stack}`);
  if (text.includes(COMPOSE_MARKERS.start) || text.includes(COMPOSE_MARKERS.end))
    fail(`recipe ${id} Compose fragment may not contain manager markers`);
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const firstIndex = lines.findIndex((line) => line.trim());
  const wrapped = /^services:\s*$/.test(lines[firstIndex]);
  const body = wrapped ? lines.slice(firstIndex + 1) : lines;
  const firstService = body.find((line) => line.trim() && !line.trimStart().startsWith('#'));
  const serviceIndent = /^( {0,2})[a-zA-Z0-9_-]+:\s*$/.exec(firstService ?? '')?.[1];
  if (wrapped && serviceIndent !== '  ')
    fail(`recipe ${id} Compose file for ${stack} must contain services indented by two spaces`);
  if (serviceIndent === undefined || serviceIndent.length === 1)
    fail(`recipe ${id} Compose fragment for ${stack} must contain service entries at the root or two-space indent`);
  const normalizedLines = body.map((line) => (line && serviceIndent.length === 0 ? `  ${line}` : line));
  for (const line of normalizedLines) {
    if (line && !line.startsWith('  '))
      fail(`recipe ${id} Compose fragment for ${stack} has a line outside the services mapping`);
  }
  return {
    text: normalizedLines.join('\n').trimEnd(),
    services: normalizedLines.map((line) => /^  ([a-zA-Z0-9_-]+):\s*$/.exec(line)?.[1]).filter(Boolean),
  };
}

function applyNodeDependencies(root, preparedFiles, declarations, id) {
  const preparedByTarget = new Map(preparedFiles.map((file) => [file.target, file]));
  const updatedManifests = new Map();
  const applied = [];
  for (const declaration of declarations) {
    const filePath = targetPath(root, declaration.manifest);
    const prepared = preparedByTarget.get(declaration.manifest);
    if (!prepared && !existsSync(filePath)) fail(`Node package manifest does not exist: ${declaration.manifest}`);
    if (!prepared) {
      const info = lstatSync(filePath);
      if (!info.isFile() || info.isSymbolicLink())
        fail(`Node package manifest is not a regular file: ${declaration.manifest}`);
    }
    let content = prepared?.content ?? updatedManifests.get(filePath) ?? readFileSync(filePath);
    let packageManifest;
    try {
      packageManifest = JSON.parse(content.toString('utf8'));
    } catch (error) {
      fail(`cannot parse Node package manifest ${declaration.manifest}: ${error.message}`);
    }
    if (!packageManifest || typeof packageManifest !== 'object' || Array.isArray(packageManifest))
      fail(`Node package manifest is not an object: ${declaration.manifest}`);
    const section = packageManifest[declaration.section] ?? {};
    if (!section || typeof section !== 'object' || Array.isArray(section))
      fail(`${declaration.section} in ${declaration.manifest} must be an object`);
    for (const otherSection of DEPENDENCY_SECTIONS) {
      if (otherSection === declaration.section) continue;
      const existing = packageManifest[otherSection]?.[declaration.name];
      if (existing !== undefined)
        fail(`${declaration.name} is already declared in ${otherSection} of ${declaration.manifest}`);
    }
    const existingVersion = section[declaration.name];
    if (existingVersion !== undefined && existingVersion !== declaration.version) {
      fail(
        `${declaration.name} in ${declaration.manifest} is already ${existingVersion}; recipe ${id} requests ${declaration.version}`,
      );
    }
    const inserted = existingVersion === undefined;
    if (inserted) {
      section[declaration.name] = declaration.version;
      packageManifest[declaration.section] = section;
      content = Buffer.from(`${JSON.stringify(packageManifest, null, 2)}\n`);
      if (prepared) preparedByTarget.set(declaration.manifest, { ...prepared, content });
      else updatedManifests.set(filePath, content);
    }
    applied.push({ ...declaration, inserted });
  }
  return { prepared: [...preparedByTarget.values()], updatedManifests, applied };
}

function renderComposeUpdates(root, registry, nextRegistry, incomingFiles) {
  const filesByTarget = new Map(incomingFiles.map((file) => [file.target, file.content]));
  const incomingRecipe = Object.keys(nextRegistry.recipes).find((id) => !registry.recipes[id]);
  const incomingCompose = nextRegistry.recipes[incomingRecipe]?.compose ?? {};
  const changedStacks = new Set(Object.keys(incomingCompose));

  const updates = [];
  for (const stack of changedStacks) {
    const composePath = targetPath(root, `deploy/${stack}/compose.yml`);
    const composeInfo = existsSync(composePath) ? lstatSync(composePath) : undefined;
    if (!composeInfo?.isFile() || composeInfo.isSymbolicLink())
      fail(`deploy/${stack}/compose.yml must be a regular file`);
    const original = readFileSync(composePath, 'utf8');
    const { startIndex, regionStart, endIndex } = composeRegion(original, stack, registry.composeHashes[stack]);
    const outsideManagedSection = `${original.slice(0, startIndex)}${original.slice(endIndex)}`;
    const servicesStart = outsideManagedSection.indexOf('services:');
    const networksStart = outsideManagedSection.indexOf('\nnetworks:', servicesStart);
    if (servicesStart < 0 || networksStart < 0)
      fail(`deploy/${stack}/compose.yml must keep top-level services and networks sections`);
    const servicesContent = outsideManagedSection.slice(servicesStart, networksStart);
    const serviceNames = new Set([...servicesContent.matchAll(/^  ([a-zA-Z0-9_-]+):\s*$/gm)].map((match) => match[1]));
    let region = '';
    for (const [id, record] of Object.entries(nextRegistry.recipes).toSorted(([a], [b]) => a.localeCompare(b))) {
      const target = record.compose?.[stack];
      if (!target) continue;
      let fragment;
      if (filesByTarget.has(target)) fragment = filesByTarget.get(target).toString('utf8');
      else {
        const path = targetPath(root, target);
        const content = readFileSync(path);
        if (hash(content) !== record.files[target])
          fail(`installed Compose fragment ${target} was edited; review it before adding another recipe`);
        fragment = content.toString('utf8');
      }
      const parsed = validateComposeFragment(fragment, id, stack);
      for (const service of parsed.services) {
        if (serviceNames.has(service)) fail(`Compose service ${service} from ${id} conflicts in the ${stack} stack`);
        serviceNames.add(service);
      }
      region += `  # Optional recipe: ${id}\n${parsed.text}\n`;
    }
    const updated = `${original.slice(0, regionStart)}${region}${original.slice(endIndex)}`;
    updates.push({ stack, path: composePath, original, updated, digest: hash(region) });
    nextRegistry.composeHashes[stack] = hash(region);
  }
  return updates;
}

function listRecipes(root, catalog, registry) {
  const installed = new Set(Object.keys(registry.recipes));
  if (catalog.length === 0) console.log('No recipes are available at the accepted template baseline.');
  for (const recipe of catalog)
    console.log(`${installed.has(recipe.id) ? '[installed]' : '[available]'} ${recipe.id} — ${recipe.description}`);
  if (installed.size > 0) {
    const available = new Set(catalog.map((recipe) => recipe.id));
    for (const id of installed) if (!available.has(id)) console.log(`[installed, unavailable at baseline] ${id}`);
  }
}

function prepareDevServices(root, additions) {
  if (additions.size === 0) return [];
  const path = targetPath(root, DEV_SERVICES_PATH);
  if (!existsSync(path) || !lstatSync(path).isFile())
    fail(`${DEV_SERVICES_PATH} must be a regular file. Apply the host development setup from the template first.`);
  const original = readFileSync(path);
  const registry = parseJson(path, 'development service registry');
  const { services } = validateRegistry(registry);
  for (const [name, service] of additions) {
    if (services.has(name)) fail(`host service ${name} already exists in ${DEV_SERVICES_PATH}`);
    services.set(name, service);
  }
  registry.services = Object.fromEntries(services);
  validateRegistry(registry);
  return [{ path, original, updated: `${JSON.stringify(registry, null, 2)}\n` }];
}

function addRecipe(root, worktree, catalog, registry, id) {
  const entry = catalog.find((recipe) => recipe.id === id);
  if (!entry) fail(`recipe ${id} is not available at the accepted template baseline`);
  if (registry.recipes[id]) fail(`recipe ${id} is already installed`);
  const { files, compose, nodeDependencies, postInstall, devServices } = readManifest(worktree, entry);
  const conflicts = files.filter(({ target }) => existsSync(targetPath(root, target))).map(({ target }) => target);
  if (conflicts.length) fail(`recipe ${id} conflicts with existing files: ${conflicts.join(', ')}`);

  const needsScope =
    files.some((file) => file.projectScope) ||
    nodeDependencies.some(({ name }) => name.startsWith(RECIPE_SCOPE_PREFIX));
  const scope = needsScope ? installedScopePrefix(root) : undefined;
  const sourceFiles = files.map(({ source, target, projectScope }) => {
    const content = readFileSync(join(worktree, source));
    if (!projectScope) return { target, content };
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
    } catch {
      fail(`projectScope requires a UTF-8 text file: ${source}`);
    }
    return { target, content: Buffer.from(text.replaceAll(RECIPE_SCOPE_PREFIX, scope)) };
  });
  const resolvedDependencies = nodeDependencies.map((dependency) =>
    dependency.name.startsWith(RECIPE_SCOPE_PREFIX)
      ? { ...dependency, name: scope + dependency.name.slice(RECIPE_SCOPE_PREFIX.length) }
      : dependency,
  );
  const dependencyChanges = applyNodeDependencies(root, sourceFiles, resolvedDependencies, id);
  const prepared = dependencyChanges.prepared;

  const next = structuredClone(registry);
  next.recipes[id] = {
    sourceCommit: projectMetadata(root).baseline,
    files: Object.fromEntries(prepared.map(({ target, content }) => [target, hash(content)])),
    compose,
    nodeDependencies: dependencyChanges.applied,
    ...(postInstall === undefined ? {} : { postInstall }),
    ...(devServices.size ? { devServices: [...devServices.keys()] } : {}),
  };
  const composeWrites = renderComposeUpdates(root, registry, next, prepared);
  const devServiceWrites = prepareDevServices(root, devServices);
  const preparedTargets = new Set(prepared.map(({ target }) => targetPath(root, target)));
  const manifestWrites = [...dependencyChanges.updatedManifests]
    .filter(([path]) => !preparedTargets.has(path))
    .map(([path, content]) => ({ path, content, original: readFileSync(path) }));

  const created = [];
  const replaced = [];
  try {
    for (const { target, content } of prepared) {
      const path = targetPath(root, target);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, { flag: 'wx' });
      created.push(path);
    }
    for (const { path, content, original } of manifestWrites) {
      replaced.push({ path, original });
      writeFileSync(path, content);
    }
    for (const { path, updated, original } of [...composeWrites, ...devServiceWrites]) {
      replaced.push({ path, original: Buffer.from(original) });
      writeFileSync(path, updated);
    }
    writeJson(root, next);
  } catch (error) {
    for (const path of created) rmSync(path, { force: true });
    for (const { path, original } of replaced) writeFileSync(path, original);
    throw error;
  }
  for (const { target } of prepared) console.log(`Added ${target}`);
  for (const dependency of dependencyChanges.applied) {
    if (dependency.inserted)
      console.log(`Added ${dependency.name}@${dependency.version} to ${dependency.manifest} (${dependency.section}).`);
  }
  for (const { stack } of composeWrites) console.log(`Updated deploy/${stack}/compose.yml.`);
  if (devServices.size)
    console.log(`Added host services to ${DEV_SERVICES_PATH}: ${[...devServices.keys()].join(', ')}`);
  console.log(`Installed recipe ${id} from ${next.recipes[id].sourceCommit}.`);
  if (
    dependencyChanges.applied.some((dependency) => dependency.inserted) ||
    prepared.some(({ target }) => /^(apps|libs)\/[^/]+\/package\.json$/.test(target))
  )
    console.log('Run pnpm install to update the workspace lockfile for the added Node packages or dependencies.');
  if (prepared.some(({ target }) => target === 'python/pyproject.toml'))
    console.log('Run uv sync --project python --locked to install the Python project dependencies.');
  if (postInstall) console.log(`Next steps: ${postInstall}`);
}

export async function runCommand(args = process.argv.slice(2), cwd = process.cwd()) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: { source: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const [command, id, ...extra] = positionals;
  if (!['list', 'add'].includes(command) || extra.length || (command === 'list' ? id !== undefined : !id)) {
    fail(HELP.trim());
  }
  if (id && !ID_PATTERN.test(id)) fail('recipe ID must use lowercase letters, digits and hyphens');

  const root = realpathSync(cwd);
  const { derivation, baseline } = projectMetadata(root);
  const registry = readRegistry(root);
  const sources = canonicalSources(root, derivation, values.source);
  const source = fetchBaseline(root, sources, baseline);
  try {
    const catalog = loadCatalog(source.worktree);
    if (command === 'list') return listRecipes(root, catalog, registry);
    return addRecipe(root, source.worktree, catalog, registry, id);
  } finally {
    rmSync(source.temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCommand().catch((error) => {
    console.error(`recipes: ${error.message}`);
    process.exitCode = 1;
  });
}
