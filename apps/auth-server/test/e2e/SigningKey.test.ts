import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLocalJWKSet, jwtVerify } from 'jose';
import type { JSONWebKeySet } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AppConfig } from '../../src/config';
import { TokenService } from '../../src/providers/TokenService';
import { prepareTestApi, type TestApi } from './testApi';

let firstApi: TestApi;
let keyDirname: string;
let accessToken: string;
let firstJwks: JSONWebKeySet;

beforeAll(async () => {
  keyDirname = await mkdtemp(join(tmpdir(), 'template-auth-signing-key-'));
  firstApi = await prepareTestApi({ keyDirname });
  await firstApi.start();
  await firstApi.seedUser();
  const login = await firstApi.fetch('/api/v1/auth/local/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-password-123' }),
  });
  accessToken = ((await login.json()) as { accessToken: string }).accessToken;
  firstJwks = (await firstApi.fetch('/.well-known/jwks.json').then((response) => response.json())) as JSONWebKeySet;
});
afterAll(async () => {
  await firstApi?.close();
  await rm(keyDirname, { recursive: true, force: true });
});

describe('persisted broker signing key', () => {
  it('loads the persisted key in a new service instance and verifies old tokens', async () => {
    const tokenService = Object.assign(new TokenService(), {
      config: {
        keyDirname,
        authIssuer: firstApi.config.authIssuer,
        authAudience: firstApi.config.authAudience,
      } as AppConfig,
    }) as unknown as TokenService;
    const secondJwks = await tokenService.jwks();
    expect(secondJwks).toEqual(firstJwks);
    const { payload, protectedHeader } = await jwtVerify(accessToken, createLocalJWKSet(secondJwks), {
      issuer: firstApi.config.authIssuer,
      audience: firstApi.config.authAudience,
      algorithms: ['RS256'],
    });
    expect(protectedHeader).toMatchObject({ alg: 'RS256', kid: 'main', typ: 'at+jwt' });
    expect(payload.sub).toBeTruthy();
    expect(JSON.stringify(secondJwks)).not.toContain('"d"');
  });
});
