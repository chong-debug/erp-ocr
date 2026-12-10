import { generateKeyPair } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile, readFile, link, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { errors, exportJWK, importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';

import { AppConfig } from '../config';

type Keys = { privateKey: Awaited<ReturnType<typeof importPKCS8>>; publicKey: Awaited<ReturnType<typeof importSPKI>> };
export class TokenService {
  @Inject() declare private config: AppConfig;
  private keys?: Promise<Keys>;

  ready(): Promise<Keys> {
    return (this.keys ??= this.loadKeys().catch((error) => {
      this.keys = undefined;
      throw error;
    }));
  }

  async sign(userId: ObjectId, sessionId: ObjectId, expiresAt: number): Promise<string> {
    const { privateKey } = await this.ready();
    return new SignJWT({ sid: sessionId.toHexString() })
      .setProtectedHeader({ alg: 'RS256', kid: 'main', typ: 'at+jwt' })
      .setSubject(userId.toHexString())
      .setIssuer(this.config.authIssuer)
      .setAudience(this.config.authAudience)
      .setIssuedAt()
      .setExpirationTime(expiresAt)
      .sign(privateKey);
  }

  async jwks(): Promise<{ keys: Record<string, unknown>[] }> {
    const { publicKey } = await this.ready();
    return { keys: [{ ...(await exportJWK(publicKey)), use: 'sig', alg: 'RS256', kid: 'main' }] };
  }

  async verify(token: string): Promise<{ userId: ObjectId; sessionId: ObjectId } | null> {
    const { publicKey } = await this.ready();
    try {
      const { payload } = await jwtVerify(token, publicKey, {
        algorithms: ['RS256'],
        issuer: this.config.authIssuer,
        audience: this.config.authAudience,
        requiredClaims: ['sub', 'sid', 'iat', 'exp'],
      });
      if (
        typeof payload.sub !== 'string' ||
        !ObjectId.isValid(payload.sub) ||
        typeof payload.sid !== 'string' ||
        !ObjectId.isValid(payload.sid)
      )
        return null;
      return { userId: new ObjectId(payload.sub), sessionId: new ObjectId(payload.sid) };
    } catch (error) {
      if (error instanceof errors.JOSEError) return null;
      throw error;
    }
  }

  private async loadKeys(): Promise<Keys> {
    const directory = this.config.keyDirname;
    const path = join(directory, 'access-token.json');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (!existsSync(path)) {
      const pair = await promisify(generateKeyPair)('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });
      const temporary = await mkdtemp(join(directory, '.key-'));
      try {
        const candidate = join(temporary, 'pair.json');
        await writeFile(candidate, JSON.stringify(pair), { mode: 0o600 });
        // Publish the complete file atomically without replacing another instance's keypair.
        try {
          await link(candidate, path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      } finally {
        await rm(temporary, { recursive: true });
      }
    }
    const pair = JSON.parse(await readFile(path, 'utf8')) as { privateKey: string; publicKey: string };
    return {
      privateKey: await importPKCS8(pair.privateKey, 'RS256'),
      publicKey: await importSPKI(pair.publicKey, 'RS256'),
    };
  }
}
