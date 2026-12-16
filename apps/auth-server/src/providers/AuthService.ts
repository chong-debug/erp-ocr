import type { LocalCredentials, BrokerAuthenticatedResponse, TokenResponse } from '@erp-ocr/contract/auth';
import { AuthAccountRepository, AuthIdentityRepository } from '@erp-ocr/db/auth';
import { unauthenticated, tooManyRequests } from '@erp-ocr/http';
import type { AuthSession } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';

import { LocalAuthProvider } from '../auth/LocalAuthProvider';
import { AppConfig } from '../config';
import { invalidCredentials, sessionExpired } from '../errors';
import { AuthAuditService } from './AuthAuditService';
import { LoginThrottleService } from './LoginThrottleService';
import { SessionService } from './SessionService';
import { TokenService } from './TokenService';

export class AuthService {
  @Inject() declare private localProvider: LocalAuthProvider;
  @Inject() declare private authIdentityRepository: AuthIdentityRepository;
  @Inject() declare private authAccountRepository: AuthAccountRepository;
  @Inject() declare private sessionService: SessionService;
  @Inject() declare private tokenService: TokenService;
  @Inject() declare private loginThrottleService: LoginThrottleService;
  @Inject() declare private config: AppConfig;
  @Inject() declare private authAuditService: AuthAuditService;

  async authenticate(
    credentials: LocalCredentials,
    ip: string,
    correlationId?: string,
  ): Promise<{ body: BrokerAuthenticatedResponse; refreshToken: string }> {
    const keys = { username: `local:${credentials.username}`, ip };
    if (await this.loginThrottleService.retryAfterSec(keys)) {
      await this.failedLogin('throttled', correlationId);
      throw tooManyRequests();
    }
    const verified = await this.localProvider.verify(credentials);
    if (!verified) {
      await this.loginThrottleService.recordFailure(keys);
      await this.failedLogin('invalid_credentials', correlationId);
      throw invalidCredentials();
    }
    const identity = await this.authIdentityRepository.findOne(verified);
    const account = identity
      ? await this.authAccountRepository.findOne({ _id: identity.accountId, status: 'active' })
      : null;
    if (!account) {
      await this.failedLogin('invalid_credentials', correlationId);
      throw invalidCredentials();
    }
    await this.loginThrottleService.recordSuccess(keys);
    const { session, token } = await this.sessionService.create(account._id, 'local');
    const body = { kind: 'authenticated' as const, ...(await this.tokenResponse(session)) };
    await this.authAuditService.record(
      {
        action: 'auth.login_succeeded',
        outcome: 'succeeded',
        actor: this.authAuditService.principal(account._id),
        target: { type: 'session', id: session._id.toHexString() },
        data: { provider: 'local' },
      },
      correlationId,
    );
    return { body, refreshToken: token };
  }

  async refresh(presented: string | undefined, correlationId?: string) {
    if (!presented) throw unauthenticated();
    const rotated = await this.sessionService.rotate(presented, correlationId);
    if (!rotated) throw sessionExpired();
    const account = await this.authAccountRepository.findOne(
      { _id: rotated.session.accountId, status: 'active' },
      { projection: { _id: 1 } },
    );
    if (!account) {
      if (await this.sessionService.revoke(rotated.session._id))
        await this.authAuditService.record(
          {
            action: 'auth.session_revoked',
            outcome: 'succeeded',
            actor: { kind: 'system', name: 'session-validation' },
            target: { type: 'session', id: rotated.session._id.toHexString() },
            data: { reason: 'account_inactive' },
          },
          correlationId,
        );
      throw sessionExpired();
    }
    return { body: await this.tokenResponse(rotated.session), refreshToken: rotated.token };
  }

  logout(presented: string | undefined, correlationId?: string): Promise<void> {
    return this.sessionService.logout(presented, correlationId);
  }

  private failedLogin(reason: 'invalid_credentials' | 'throttled', correlationId?: string) {
    return this.authAuditService.record(
      { action: 'auth.login_failed', outcome: 'failed', actor: { kind: 'anonymous' }, data: { reason } },
      correlationId,
    );
  }

  private async tokenResponse(session: AuthSession): Promise<TokenResponse> {
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(now + this.config.accessTokenTtlSec, Math.floor(session.expiresAt.getTime() / 1000));
    if (expiresAt <= now) throw sessionExpired();
    return {
      accessToken: await this.tokenService.sign(session.accountId!, session._id, expiresAt),
      tokenType: 'Bearer',
      expiresIn: expiresAt - now,
    };
  }
}
