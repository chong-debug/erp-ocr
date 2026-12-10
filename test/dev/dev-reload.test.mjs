import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

for (const app of ['core-server', 'auth-server']) {
  test(`${app} dev restarts after source and config edits and recovers from build errors`, async (t) => {
    const scratch = mkdtempSync(join(tmpdir(), 'template-dev-reload-'));
    const appDir = join(scratch, 'app');
    const appRoot = fileURLToPath(new URL(`../../apps/${app}`, import.meta.url));
    mkdirSync(appDir);
    symlinkSync(join(appRoot, 'node_modules'), join(appDir, 'node_modules'));
    for (const file of ['dev.cjs', 'package.json', 'swc.config.cjs']) {
      copyFileSync(join(appRoot, file), join(appDir, file));
    }
    for (const dir of ['src', 'lib', 'volumes']) mkdirSync(join(appDir, dir));
    const source = join(appDir, 'src/service.ts');
    const library = join(appDir, 'lib/value.ts');
    const config = join(appDir, 'volumes/config.json');
    writeFileSync(source, 'export const service = "source-one";');
    writeFileSync(library, 'export const value = "library-one";');
    writeFileSync(config, '{"version":"config-one"}');
    writeFileSync(
      join(appDir, 'src/bootstrap.ts'),
      `import { readFileSync } from 'node:fs';
import { service } from './service';
import { value } from '../lib/value';
const config = JSON.parse(readFileSync('volumes/config.json', 'utf8'));
console.log('READY', service, value, config.version);
setInterval(() => {}, 1000);
`,
    );
    const child = spawn(process.execPath, [join(appDir, 'dev.cjs')], {
      cwd: appDir,
      env: { ...process.env, APP_VOLUMES_DIR: join(appDir, 'volumes') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
      rmSync(scratch, { recursive: true, force: true });
    });
    async function expectOutput(expected) {
      const deadline = Date.now() + 15000;
      while (!output.includes(expected) && Date.now() < deadline) await setTimeout(50);
      assert.ok(output.includes(expected), `Missing ${expected}\n${output}`);
    }

    await expectOutput('READY source-one library-one config-one');
    writeFileSync(source, 'export const service = "source-two";');
    await expectOutput('READY source-two library-one config-one');
    // Atomic replacement covers editor and agent saves, including source outside src.
    writeFileSync(`${library}.tmp`, 'export const value = "library-two";');
    renameSync(`${library}.tmp`, library);
    await expectOutput('READY source-two library-two config-one');
    writeFileSync(config, '{"version":"config-two"}');
    await expectOutput('READY source-two library-two config-two');
    writeFileSync(source, 'export const service = ;');
    await expectOutput('ERROR');
    writeFileSync(source, 'export const service = "recovered";');
    await expectOutput('READY recovered library-two config-two');
  });
}
