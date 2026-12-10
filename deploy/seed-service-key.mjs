// Seed matching service keys in auth/core configs, preserving existing values and private file permissions.
// Requires Node.js built-ins only. Run from the deployment volume root: node /path/to/seed-service-key.mjs.
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const configs = ['auth-server/config.json', 'core-server/config.json'].map((path) => {
  let config;
  try {
    config = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`Cannot read valid JSON configuration from ${path}.`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error(`Expected a configuration object in ${path}.`);
  const key = config.serviceKey;
  if (key !== undefined && key !== '' && (typeof key !== 'string' || key.length < 32))
    throw new Error(`serviceKey in ${path} must contain at least 32 characters.`);
  return { path, config, key };
});
const keys = new Set(configs.map(({ key }) => key).filter((key) => key !== undefined && key !== ''));
if (keys.size > 1)
  throw new Error('Auth-server and core-server service keys differ; reconcile them before running setup again.');
const serviceKey = keys.values().next().value ?? randomBytes(32).toString('hex');
for (const { path, config, key } of configs) {
  if (key !== serviceKey) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify({ ...config, serviceKey }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  chmodSync(path, 0o600);
}
console.log('Auth-server and core-server service keys are configured.');
