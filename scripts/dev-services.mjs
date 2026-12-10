// Internal commands used by dev.sh to validate, list and launch host services.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { constants } from 'node:os';
import { argv, chdir, env } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const registryURL = new URL('../deploy/dev/services.json', import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const isText = (value) => typeof value === 'string' && !value.includes('\0');
const isArgs = (value) => Array.isArray(value) && value.every(isText);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function expand(value) {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
    if (env[name] === undefined) throw new Error(`set ${name} before launching the service`);
    return env[name];
  });
}

export function validateServices(config) {
  if (!isRecord(config)) throw new Error('host services must be an object');
  const services = new Map(Object.entries(config));
  const labels = new Set(['help']);
  for (const [name, service] of services) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || name === 'help') throw new Error(`invalid host service name: ${name}`);
    if (!isRecord(service) || !isArgs(service.command) || !service.command[0])
      throw new Error(`service ${name} needs a non-empty command array`);
    const label = service.label === undefined ? name : service.label;
    if (!isText(label) || !/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(label) || label !== label.trim())
      throw new Error(`invalid tmux window label for service ${name}`);
    if (labels.has(label)) throw new Error(`tmux window label "${label}" is already in use`);
    labels.add(label);
    for (const key of ['up', 'task', 'requiresSetup']) {
      if (service[key] !== undefined && typeof service[key] !== 'boolean')
        throw new Error(`service ${name} field ${key} must be a boolean`);
    }
    if (service.task && service.up) throw new Error(`one-off task ${name} cannot have up enabled`);
    if (service.cwd !== undefined && (!isText(service.cwd) || !service.cwd))
      throw new Error(`service ${name} needs a valid working directory`);
    if (service.defaultArgs !== undefined && !isArgs(service.defaultArgs))
      throw new Error(`service ${name} defaultArgs must be an array of strings`);
    if (
      service.env !== undefined &&
      (!isRecord(service.env) ||
        Object.entries(service.env).some(([key, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || !isText(value)))
    ) {
      throw new Error(`service ${name} env must map environment names to strings`);
    }
  }
  return services;
}

export function validateRegistry(registry) {
  if (!isRecord(registry) || !isArgs(registry.setupFiles))
    throw new Error('deploy/dev/services.json must contain services and setupFiles');
  return { services: validateServices(registry.services), setupFiles: registry.setupFiles };
}

function checkSetup(setupFiles) {
  if (setupFiles.some((file) => !statSync(expand(file), { throwIfNoEntry: false })?.isFile()))
    throw new Error('run scripts/dev.sh setup first');
}

function main([action, name, ...args]) {
  const { services, setupFiles } = validateRegistry(JSON.parse(readFileSync(registryURL, 'utf8')));
  chdir(root);
  if (action === 'session-services') {
    const apps = [...services].filter(([, service]) => service.up);
    if (!apps.length) throw new Error('enable up for at least one host service in deploy/dev/services.json');
    if (apps.some(([, service]) => service.requiresSetup)) checkSetup(setupFiles);
    for (const [app, service] of apps) console.log(`${app}\t${service.label ?? app}`);
    return;
  }

  const service = services.get(name);
  if (!service)
    throw new Error(`unknown host service "${name ?? ''}". Available services: ${[...services.keys()].join(', ')}`);
  if (action === 'check-loop') {
    if (service.task) throw new Error(`use scripts/dev.sh run ${name} for this one-off task`);
    return;
  }
  if (action !== 'run') throw new Error('use scripts/dev.sh run SERVICE [ARGS]');
  if (service.requiresSetup) checkSetup(setupFiles);

  const serviceEnv = Object.fromEntries(Object.entries(service.env ?? {}).map(([key, value]) => [key, expand(value)]));
  const command = [...service.command, ...(args.length ? [] : (service.defaultArgs ?? []))].map(expand);
  const [executable, ...commandArgs] = command;
  const result = spawnSync(executable, [...commandArgs, ...args], {
    cwd: expand(service.cwd ?? '.'),
    env: { ...env, NODE_ENV: 'development', ...serviceEnv },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.signal ? 128 + constants.signals[result.signal] : (result.status ?? 1);
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  try {
    main(argv.slice(2));
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  }
}
