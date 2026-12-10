import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

for (const app of ['auth-server', 'core-server']) {
  test(`${app} production SWC plugin preserves dependency-injection metadata`, async (t) => {
    const scratch = mkdtempSync(join(tmpdir(), 'template-build-metadata-'));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const appRoot = fileURLToPath(new URL(`../../apps/${app}/`, import.meta.url));
    const require = createRequire(join(appRoot, 'package.json'));
    const esbuild = require('esbuild');
    const swc = require('unplugin-swc').default;
    const swcOptions = require('./swc.config.cjs');
    const entry = join(scratch, 'entry.ts');
    const output = join(scratch, 'bundle.mjs');
    writeFileSync(
      entry,
      `import 'reflect-metadata';
function injectable(target: Function) {}
function inject(target: object, key: string) {}
class Dependency {}
@injectable
class Service {
  @inject dependency!: Dependency;
  constructor(public argument: Dependency) {}
}
if (Reflect.getMetadata('design:type', Service.prototype, 'dependency') !== Dependency) {
  throw new Error('Property injection metadata was lost');
}
if (Reflect.getMetadata('design:paramtypes', Service)?.[0] !== Dependency) {
  throw new Error('Constructor injection metadata was lost');
}
`,
    );
    await esbuild.build({
      absWorkingDir: appRoot,
      entryPoints: [entry],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      nodePaths: [join(appRoot, 'node_modules')],
      plugins: [swc.esbuild(swcOptions)],
    });
    const result = spawnSync(process.execPath, [output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
}
