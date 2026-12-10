import { URL } from 'node:url';

import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

import { AppConfig } from '../config';

export class TokenService {
  @Inject() declare private config: AppConfig;
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  ready() {
    return (this.jwks ??= createRemoteJWKSet(new URL(this.config.authJwksURL), { timeoutDuration: 3000 }));
  }

  async verify(
    token: string,
  ): Promise<{ issuer: string; subject: string; sessionId: ObjectId; issuedAt: Date } | null> {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.ready(), {
        algorithms: ['RS256'],
        issuer: this.config.authIssuer,
        audience: this.config.authAudience,
        requiredClaims: ['sub', 'sid', 'iat', 'exp'],
      });
      if (
        protectedHeader.typ !== 'at+jwt' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        !ObjectId.isValid(payload.sid) ||
        typeof payload.iat !== 'number'
      )
        return null;
      return {
        issuer: this.config.authIssuer,
        subject: payload.sub,
        sessionId: new ObjectId(payload.sid),
        issuedAt: new Date(payload.iat * 1000),
      };
    } catch (error) {
      if (error instanceof errors.JOSEError) return null;
      throw error;
    }
  }
}
