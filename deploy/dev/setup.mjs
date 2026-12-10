// Seed private host development configs. Existing configs are left for the developer to edit.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [repo, volumesDir] = process.argv.slice(2);
const { CORE_PORT, AUTH_PORT, MONGO_PORT, PROJECT_NAME } = process.env;

function port(value, name) {
  const number = Number(value);
  if (!/^\d+$/.test(value ?? '') || number < 1024 || number > 65535) {
    throw new Error(`${name} must be a port from 1024 through 65535`);
  }
  return number;
}

const corePort = port(CORE_PORT, 'CORE_PORT');
const authPort = port(AUTH_PORT, 'AUTH_PORT');
const mongoPort = port(MONGO_PORT, 'MONGO_PORT');
if (new Set([corePort, authPort, mongoPort, port(process.env.WEB_DEV_PORT, 'WEB_DEV_PORT')]).size !== 4) {
  throw new Error('Development ports must be distinct');
}

const databaseURL = `mongodb://127.0.0.1:${mongoPort}/?replicaSet=rs0&directConnection=true`;

for (const app of ['auth-server', 'core-server', 'migrator']) {
  const dir = join(volumesDir, app);
  const target = join(dir, 'config.json');
  if (existsSync(target)) continue;
  const template = readFileSync(join(repo, 'deploy/dev/templates', app, 'config.json'), 'utf8');
  const config = JSON.parse(template.replace(/\{\{projectName\}\}/g, PROJECT_NAME));
  if (app === 'migrator') {
    for (const database of config.targets) database.databaseURL = databaseURL;
  } else {
    config.databaseURL = databaseURL;
    config.port = app === 'auth-server' ? authPort : corePort;
    config.logDirname = join(dir, 'logs');
    if (app === 'auth-server') {
      config.keyDirname = join(dir, 'keys');
    } else {
      config.authServiceURL = `http://127.0.0.1:${authPort}/api/v1`;
      config.authJwksURL = `http://127.0.0.1:${authPort}/.well-known/jwks.json`;
    }
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  console.log(`Created ${target}`);
}
