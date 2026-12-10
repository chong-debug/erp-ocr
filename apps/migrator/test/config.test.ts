import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { readConfig } from '../src/config';

const target = (over = {}) => ({
  name: 'main',
  databaseURL: 'mongodb://localhost:27017',
  databaseName: 'x',
  migrations: 'set-a',
  ...over,
});

const temporary: string[] = [];
afterEach(() => {
  for (const folder of temporary.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function read(json: unknown) {
  const folder = mkdtempSync(join(tmpdir(), 'template-migrator-config-'));
  temporary.push(folder);
  const path = join(folder, 'config.json');
  writeFileSync(path, JSON.stringify(json));
  return readConfig(path, ['set-a', 'set-b']);
}

describe('readConfig', () => {
  it('autoMigrate defaults to false; a target may override it', () => {
    const config = read({ targets: [target(), target({ name: 'b', migrations: 'set-b', autoMigrate: true })] });
    expect(config.autoMigrate).toBe(false);
    expect(config.targets.map((t) => t.autoMigrate)).toEqual([undefined, true]);
  });

  it('refuses no targets, duplicate names, an unknown set and unknown keys', () => {
    expect(() => read({ targets: [] })).toThrow(/invalid/);
    expect(() => read({ targets: [target({ databaseURL: '' })] })).toThrow(/invalid/);
    expect(() => read({ targets: [target({ databaseName: '' })] })).toThrow(/invalid/);
    expect(() => read({ targets: [target(), target()] })).toThrow(/names must be unique/);
    expect(() => read({ targets: [target({ migrations: 'nope' })] })).toThrow(/one of: set-a, set-b/);
    expect(() => read({ targets: [target({ databaseUrl: 'x' })] })).toThrow(/invalid/);
  });

  it('a missing or broken file says which', () => {
    expect(() => readConfig('/nonexistent/config.json', [])).toThrow(/Cannot read the config \/nonexistent/);
  });
});
