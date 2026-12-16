import { once } from 'node:events';
import { createServer } from 'node:http';

import { ObjectId } from 'bson';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AppConfig } from '../../src/config';
import { TokenService } from '../../src/providers/TokenService';

const issuer = 'test-auth-server';
const audience = 'test-api';
const subject = new ObjectId().toHexString();
const sessionId = new ObjectId();
const { privateKey, publicKey } = await generateKeyPair('RS256');
const publicJwk = { ...(await exportJWK(publicKey)), use: 'sig', alg: 'RS256', kid: 'main' };
const server = createServer((request, response) => {
  if (request.url !== '/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/jwk-set+json' }).end(JSON.stringify({ keys: [publicJwk] }));
});
let tokenService: TokenService;
let jwksURL: string;

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  jwksURL = `http://127.0.0.1:${(server.address() as { port: number }).port}/.well-known/jwks.json`;
  tokenService = Object.assign(new TokenService(), {
    config: { authIssuer: issuer, authAudience: audience, authJwksURL: jwksURL } as AppConfig,
  });
});
afterAll(() => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));

async function token(options: { audience?: string; typ?: string; expiresIn?: number } = {}) {
  return new SignJWT({ sid: sessionId.toHexString() })
    .setProtectedHeader({ alg: 'RS256', kid: 'main', typ: options.typ ?? 'at+jwt' })
    .setSubject(subject)
    .setIssuer(issuer)
    .setAudience(options.audience ?? audience)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + (options.expiresIn ?? 60))
    .sign(privateKey);
}

describe('auth-server JWKS token verification', () => {
  it('accepts valid access tokens and returns their stable identity claims', async () => {
    const verified = await tokenService.verify(await token());
    expect(verified).toMatchObject({ issuer, subject, sessionId });
    expect(verified?.issuedAt).toBeInstanceOf(Date);
  });

  it.each([
    ['wrong audience', { audience: 'another-api' }],
    ['wrong token type', { typ: 'JWT' }],
    ['expired token', { expiresIn: -1 }],
  ] as const)('rejects %s', async (_description, options) => {
    expect(await tokenService.verify(await token(options))).toBeNull();
  });
});
