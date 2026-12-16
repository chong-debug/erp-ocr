import { ACCESS_TOKEN_COOKIE_KEY, authContract } from '@erp-ocr/contract/auth';
import type { TokenResponse } from '@erp-ocr/contract/auth';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';
import type { Context } from 'koa';

import { AppConfig } from '../config';
import { AuthService } from '../providers/AuthService';

const REFESH_TOKEN_COOKIE_KEY = 'refresh';

export class AuthController extends Controller {
  @Inject() declare private authService: AuthService;
  @Inject() declare private config: AppConfig;

  constructor() {
    super();
    this.implement(authContract, (r) =>
      r.handlers({
        localLogin: async (payload, ctx) => {
          const result = await this.authService.authenticate(payload, ctx.ip, ctx.state.correlationId);
          this.sessionCookies(ctx, result.body, result.refreshToken);
          return result.body;
        },
        refresh: async (ctx) => {
          try {
            const result = await this.authService.refresh(
              ctx.cookies.get(REFESH_TOKEN_COOKIE_KEY),
              ctx.state.correlationId,
            );
            this.sessionCookies(ctx, result.body, result.refreshToken);
            return result.body;
          } catch (error) {
            this.clearCookies(ctx);
            throw error;
          }
        },
        logout: async (ctx) => {
          await this.authService.logout(ctx.cookies.get(REFESH_TOKEN_COOKIE_KEY), ctx.state.correlationId);
          this.clearCookies(ctx);
        },
      }),
    );
  }

  private sessionCookies(ctx: Context, body: TokenResponse, refreshToken: string) {
    this.cookie(
      ctx,
      REFESH_TOKEN_COOKIE_KEY,
      refreshToken,
      `${this.config.apiPrefix}/auth`,
      this.config.sessionAbsoluteTtlSec * 1000,
    );
    this.cookie(ctx, ACCESS_TOKEN_COOKIE_KEY, body.accessToken, this.config.apiPrefix, body.expiresIn * 1000);
  }

  private clearCookies(ctx: Context) {
    this.cookie(ctx, REFESH_TOKEN_COOKIE_KEY, null, `${this.config.apiPrefix}/auth`);
    this.cookie(ctx, ACCESS_TOKEN_COOKIE_KEY, null, this.config.apiPrefix);
  }

  private cookie(ctx: Context, key: string, token: string | null, path: string, maxAge?: number) {
    const secure = this.config.refreshCookieSecure;
    (ctx.cookies as { secure: boolean }).secure = secure;
    ctx.cookies.set(key, token, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path,
      maxAge: token ? maxAge : undefined,
      overwrite: true,
    });
  }
}
