import { LoginThrottleRepository } from '@erp-ocr/db/auth';
import { Inject } from '@jig-software/mini-di';

/** Failures tolerated before backoff starts. Per IP is higher because multiple users may share one NAT address. */
const THRESHOLD = { user: 5, ip: 20 } as const;
/** A key is forgotten after this long without a failure. */
const WINDOW_MS = 15 * 60_000;
/** First lock length; doubles with each further failure, up to the cap. */
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

export interface ThrottleKeys {
  username?: string;
  ip: string;
}

const keysOf = ({ username, ip }: ThrottleKeys) =>
  [
    ...(username ? [{ id: `user:${username}`, threshold: THRESHOLD.user }] : []),
    { id: `ip:${ip}`, threshold: THRESHOLD.ip },
  ] as const;

const lockMs = (failures: number, threshold: number) =>
  Math.min(BASE_LOCK_MS * 2 ** (failures - threshold), MAX_LOCK_MS);

/**
 * Login throttling with exponential backoff, persisted in Mongo so a restart does not reset it. Only FAILURES count,
 * so successful logins from a shared address never trip it, and a lock is temporary rather than a hard block.
 */
export class LoginThrottleService {
  @Inject()
  declare private loginThrottleRepository: LoginThrottleRepository;

  /** Seconds until a login may be attempted, or 0 when not locked. */
  async retryAfterSec(keys: ThrottleKeys): Promise<number> {
    const now = Date.now();
    const rows = await this.loginThrottleRepository.find({
      _id: { $in: keysOf(keys).map((k) => k.id) },
      lockedUntil: { $gt: new Date(now) },
    });
    const until = Math.max(0, ...rows.map((r) => r.lockedUntil!.getTime()));
    return until > now ? Math.ceil((until - now) / 1000) : 0;
  }

  async recordFailure(keys: ThrottleKeys): Promise<void> {
    const now = Date.now();
    for (const { id, threshold } of keysOf(keys)) {
      const row = await this.loginThrottleRepository.collection.findOneAndUpdate(
        { _id: id },
        { $inc: { failures: 1 }, $set: { expiresAt: new Date(now + WINDOW_MS) }, $setOnInsert: { lockedUntil: null } },
        { upsert: true, returnDocument: 'after' },
      );
      if (row && row.failures >= threshold) {
        const lockedUntil = new Date(now + lockMs(row.failures, threshold));
        const expiresAt = new Date(Math.max(lockedUntil.getTime(), now) + WINDOW_MS);
        await this.loginThrottleRepository.updateOne({ _id: id }, { $set: { lockedUntil, expiresAt } });
      }
    }
  }

  /** A successful login clears the username's counter. The IP counter decays on its own. */
  async recordSuccess(keys: ThrottleKeys): Promise<void> {
    if (keys.username) await this.loginThrottleRepository.deleteOne({ _id: `user:${keys.username}` });
  }
}
