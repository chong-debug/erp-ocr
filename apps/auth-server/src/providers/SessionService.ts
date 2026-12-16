import { createHash, randomBytes } from 'node:crypto';

import { AuthSessionRepository, RefreshTokenRepository } from '@erp-ocr/db/auth';
import type { AuthSession } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';

import { AppConfig } from '../config';
import { AuthAuditService } from './AuthAuditService';

const hashOf = (value: string) => createHash('sha256').update(value).digest('hex');
export class SessionService {
  @Inject() declare private authSessionRepository: AuthSessionRepository;
  @Inject() declare private refreshTokenRepository: RefreshTokenRepository;
  @Inject() declare private config: AppConfig;
  @Inject() declare private authAuditService: AuthAuditService;

  active(sessionId: ObjectId, accountId?: ObjectId): Promise<AuthSession | null> {
    return this.authSessionRepository.findOne({
      _id: sessionId,
      ...(accountId ? { accountId } : {}),
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });
  }

  async create(accountId: ObjectId, providerId: string) {
    const session = await this.authSessionRepository.create({
      accountId,
      providerId,
      expiresAt: new Date(Date.now() + this.config.sessionAbsoluteTtlSec * 1000),
      revokedAt: null,
    });
    return { session, token: await this.issue(session) };
  }

  private async issue(session: AuthSession): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.refreshTokenRepository.create({
      tokenHash: hashOf(token),
      sessionId: session._id,
      expiresAt: session.expiresAt,
      spentAt: null,
    });
    return token;
  }

  async rotate(token: string, correlationId?: string) {
    const tokenHash = hashOf(token);
    // The claim must be atomic; document replacement would allow two refreshes to spend the same token.
    const claimed = await this.refreshTokenRepository.collection.findOneAndUpdate(
      { tokenHash, spentAt: null, expiresAt: { $gt: new Date() } },
      { $set: { spentAt: new Date() } },
    );
    if (!claimed) {
      const spent = await this.refreshTokenRepository.findOne({
        tokenHash,
        spentAt: { $ne: null },
        revokedAt: { $exists: false },
      });
      if (spent) {
        await this.revoke(spent.sessionId);
        await this.authAuditService.record(
          {
            action: 'auth.refresh_replay_detected',
            outcome: 'denied',
            actor: { kind: 'anonymous' },
            target: { type: 'session', id: spent.sessionId.toHexString() },
            data: {},
          },
          correlationId,
        );
      }
      return null;
    }
    const session = await this.active(claimed.sessionId);
    if (!session) return null;
    return { session, token: await this.issue(session) };
  }

  async logout(token: string | undefined, correlationId?: string): Promise<void> {
    if (!token) return;
    const record = await this.refreshTokenRepository.findOne(
      { tokenHash: hashOf(token) },
      { projection: { sessionId: 1 } },
    );
    if (!record) return;
    const session = await this.revoke(record.sessionId);
    if (session)
      await this.authAuditService.record(
        {
          action: 'auth.logout',
          outcome: 'succeeded',
          actor: this.authAuditService.principal(session.accountId),
          target: { type: 'session', id: session._id.toHexString() },
          data: {},
        },
        correlationId,
      );
  }

  async revoke(sessionId: ObjectId): Promise<AuthSession | null> {
    const now = new Date();
    return this.authSessionRepository.collection.findOneAndUpdate(
      { _id: sessionId, revokedAt: null },
      { $set: { revokedAt: now, updatedAt: now } },
    );
  }
}
