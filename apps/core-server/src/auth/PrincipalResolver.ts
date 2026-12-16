import { ACCESS_TOKEN_COOKIE_KEY } from '@erp-ocr/contract/auth';
import { UserRepository } from '@erp-ocr/db/core';
import { Inject } from '@jig-software/mini-di';
import type { Context } from 'koa';

import { TokenService } from '../providers/TokenService';
import type { Principal } from './rbac';

export class PrincipalResolver {
  @Inject() declare private tokenService: TokenService;
  @Inject() declare private userRepository: UserRepository;

  async resolve(ctx: Context): Promise<Principal | undefined> {
    // A supplied header always wins, including malformed or invalid credentials.
    const token =
      ctx.headers.authorization !== undefined
        ? /^Bearer +(\S+)$/i.exec(ctx.get('authorization').trim())?.[1]
        : ctx.method === 'GET' || ctx.method === 'HEAD'
          ? ctx.cookies.get(ACCESS_TOKEN_COOKIE_KEY)
          : undefined;
    if (!token) return;
    const claims = await this.tokenService.verify(token);
    if (!claims) return;
    const user = await this.userRepository.findOne({
      authIssuer: claims.issuer,
      authSubject: claims.subject,
      status: 'active',
    });
    if (!user || (user.authTokensValidAfter && claims.issuedAt < user.authTokensValidAfter)) return;
    return { ...user, sessionId: claims.sessionId };
  }
}
