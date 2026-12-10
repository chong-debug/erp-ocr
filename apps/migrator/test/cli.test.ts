import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const executable = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
beforeAll(() => {
  execFileSync(process.execPath, ['build.cjs'], { cwd: fileURLToPath(new URL('../', import.meta.url)) });
});
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'template-migrator-cli-'));
  mkdirSync(join(root, 'volumes'));
  writeFileSync(
    join(root, 'volumes/config.json'),
    JSON.stringify({
      targets: [
        {
          name: 'main',
          databaseName: 'template-cli-test',
          databaseURL: 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=50',
          migrations: 'core',
        },
      ],
    }),
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function cli(...args: string[]) {
  return spawnSync(process.execPath, [executable, ...args], { cwd: root, encoding: 'utf8' });
}

describe('compiled migrator', () => {
  it('prints help without connecting to the database', () => {
    const result = cli('--help');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: migrate COMMAND');
    expect(result.stderr).toBe('');
  });

  it('passes configured target names to CLI usage errors', () => {
    const result = cli('status', '--target', 'missing');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('No target missing (targets: main)');
  });

  it('returns a failure exit code when a configured dependency cannot be reached', () => {
    const result = cli('status');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('main (template-cli-test)');
    expect(result.stderr).toContain('MongoServerSelectionError');
  });
});
