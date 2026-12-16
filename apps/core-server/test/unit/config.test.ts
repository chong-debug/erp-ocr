import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Container } from '@jig-software/mini-di';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AppConfig,
  AppConfigFileSchema,
  appConfigProvider,
  AppConfigSchema,
  openRouterApiKey,
  openRouterEnv,
} from '../../src/config';

const minimum = { databaseURL: 'mongodb://127.0.0.1:27118', databaseName: 'template-test' };

describe('typed API configuration', () => {
  it('defaults to loopback, the template port and direct-client proxy handling', () => {
    expect(AppConfigSchema.parse(minimum)).toMatchObject({
      host: '127.0.0.1',
      port: 3100,
      apiPrefix: '/api/v1',
      trustedProxyCount: 0,
      runtimeSettings: {},
      authIssuer: 'template-auth-server',
      authAudience: 'template-api',
      mongoTimeoutMS: 3000,
    });
  });

  it('validates the committed example', () => {
    const example = JSON.parse(readFileSync(new URL('../../config.example.json', import.meta.url), 'utf8'));
    expect(AppConfigFileSchema.parse(example).databaseName).toBe('erp-ocr-core');
  });

  it('rejects an OpenRouter key in config.json', () => {
    expect(() => AppConfigFileSchema.parse({ ...minimum, openRouter: { apiKey: 'sk-or-file' } })).toThrow();
  });

  it.each([
    { port: -1 },
    { port: 65536 },
    { port: 1.5 },
    { host: '' },
    { apiPrefix: 'api/v1' },
    { apiPrefix: '/api/v1/' },
    { trustedProxyCount: -1 },
    { mongoTimeoutMS: 0 },
    { databaseURL: '' },
    { databaseName: '' },
    { unknownSetting: true },
    { authIssuer: '' },
    { authAudience: '' },
    { authJwksURL: 'not-a-url' },
  ])('rejects invalid configuration %j', (invalid) => {
    expect(() => AppConfigSchema.parse({ ...minimum, ...invalid })).toThrow();
  });
});

describe('OpenRouter environment variables', () => {
  const ENV_NAMES = [
    'OPENROUTER_API_KEY',
    'OPENROUTER_ALLOWED_FAMILIES',
    'OPENROUTER_MAX_OUTPUT_TOKENS',
    'OPENROUTER_REASONING_EFFORT',
  ];
  let dir: string | undefined;
  let scope: Container | undefined;

  function resolveConfig(volumesDir: string) {
    scope = new Container('config-test');
    return scope.use(appConfigProvider(volumesDir)).resolve(AppConfig);
  }

  afterEach(() => {
    scope?.destroy();
    scope = undefined;
    for (const name of ENV_NAMES) delete process.env[name];
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('maps the proof-of-concept variables and ignores empty ones', () => {
    const env = {
      OPENROUTER_API_KEY: ' sk-or-test ',
      OPENROUTER_ALLOWED_FAMILIES: 'qwen, deepseek',
      OPENROUTER_MAX_OUTPUT_TOKENS: '8192',
      OPENROUTER_REASONING_EFFORT: '',
    };
    expect(openRouterApiKey(env)).toBe('sk-or-test');
    expect(openRouterEnv(env)).toEqual({ allowedFamilies: ['qwen', 'deepseek'], maxOutputTokens: 8192 });
    expect(openRouterApiKey({ OPENROUTER_API_KEY: ' ' })).toBeUndefined();
    expect(openRouterEnv({})).toEqual({});
  });

  it('reads .env beside config.json and overrides only the variables it sets', async () => {
    dir = mkdtempSync(join(tmpdir(), 'core-config-'));
    writeFileSync(
      join(dir, 'config.json'),
      JSON.stringify({
        databaseURL: 'mongodb://127.0.0.1:27118',
        databaseName: 'x',
        openRouter: { maxOutputTokens: 4096 },
      }),
    );
    writeFileSync(join(dir, '.env'), 'OPENROUTER_API_KEY=sk-or-file\nOPENROUTER_REASONING_EFFORT=none\n');
    const { openRouter } = await resolveConfig(dir);
    expect(openRouter).toEqual({
      apiKey: 'sk-or-file',
      allowedFamilies: ['deepseek', 'qwen'],
      maxOutputTokens: 4096,
      reasoningEffort: 'none',
    });
  });

  it('rejects an invalid variable', async () => {
    dir = mkdtempSync(join(tmpdir(), 'core-config-'));
    writeFileSync(
      join(dir, 'config.json'),
      JSON.stringify({ databaseURL: 'mongodb://127.0.0.1:27118', databaseName: 'x' }),
    );
    process.env.OPENROUTER_MAX_OUTPUT_TOKENS = 'lots';
    await expect(resolveConfig(dir)).rejects.toThrow('maxOutputTokens');
  });

  it('runs without a key when the variable is unset', async () => {
    dir = mkdtempSync(join(tmpdir(), 'core-config-'));
    writeFileSync(join(dir, 'config.json'), JSON.stringify(minimum));
    expect((await resolveConfig(dir)).openRouter.apiKey).toBeUndefined();
  });
});
