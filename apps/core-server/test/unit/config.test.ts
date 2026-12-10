import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { AppConfigSchema } from '../../src/config';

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
    expect(AppConfigSchema.parse(example).databaseName).toBe('erp-ocr-core');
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
