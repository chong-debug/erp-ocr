import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

import type { Logger } from '@jig-software/logger';
import type { ChangeStream } from 'mongodb';

import { JobClient, OUTBOX_COLLECTION, type OutboxRecord } from './client';
import type { JobsConfig } from './config';

/** Watches committed enqueue intent or polls it, with reconciliation after every new stream connection. */
export class OutboxDispatcher {
  private stream?: ChangeStream<OutboxRecord>;
  private watching?: Promise<void>;
  private firstRead?: Promise<unknown>;
  private dispatch?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private stopping = false;
  private requested = false;
  private readonly controller = new AbortController();

  constructor(
    private readonly client: JobClient,
    private readonly config: JobsConfig,
    private readonly logger: Logger,
  ) {}

  async start(): Promise<void> {
    if (this.config.notificationMode === 'changeStream') {
      // Establish the cursor before reconciling so commits during the initial scan cannot fall into a watch gap.
      await this.openStream();
      this.watching = this.watch();
    }
    await this.wake();
  }

  private async openStream(): Promise<void> {
    // Keep this long-lived stream independent of the database operation timeout.
    this.stream = this.client.db.collection<OutboxRecord>(OUTBOX_COLLECTION).watch(
      [
        {
          $match: {
            $or: [
              { operationType: { $in: ['insert', 'replace'] } },
              { operationType: 'update', 'updateDescription.updatedFields.nextAttemptAt': { $exists: true } },
            ],
          },
        },
      ],
      { timeoutMS: 0 },
    );
    // The initial resume token confirms the cursor exists before its first idle getMore completes.
    // Keep that read for watch() to await; the reconciliation scan includes its first event, if any.
    const initialized = once(this.stream, 'resumeTokenChanged', { signal: this.controller.signal });
    this.firstRead = this.stream.tryNext();
    await Promise.race([initialized, this.firstRead]);
  }

  private async watch(): Promise<void> {
    while (!this.stopping) {
      try {
        if (!this.stream) await this.openStream();
        await this.firstRead;
        this.firstRead = undefined;
        await this.wake();
        for await (const change of this.stream!) {
          if (change) void this.wake();
          if (this.stopping) break;
        }
        if (!this.stopping) throw new Error('Outbox change stream closed.');
      } catch (error) {
        if (!this.stopping) this.logger.error(error, { message: 'Outbox watch failed; reconnecting and reconciling.' });
      } finally {
        await this.stream?.close();
        this.stream = undefined;
      }
      if (!this.stopping) {
        try {
          await delay(1000, undefined, { signal: this.controller.signal });
        } catch {
          break;
        }
      }
    }
  }

  private wake(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    this.requested = true;
    return (this.dispatch ??= this.flush().finally(() => {
      this.dispatch = undefined;
      if (this.requested && !this.stopping) void this.wake();
    }));
  }

  private arm(delayMS: number): void {
    clearTimeout(this.timer);
    if (!this.stopping)
      this.timer = setTimeout(
        () => {
          void this.wake();
        },
        Math.min(2_147_483_647, Math.max(1, delayMS)),
      );
  }

  private async flush(): Promise<void> {
    while (this.requested && !this.stopping) {
      this.requested = false;
      try {
        while ((await this.client.dispatchOutbox(this.controller.signal)) === 100 && !this.stopping) {
          /* Drain the backlog in bounded batches. */
        }
        if (this.config.notificationMode === 'polling') {
          this.arm(this.config.pollIntervalMS);
        } else {
          clearTimeout(this.timer);
          const next = await this.client.db.collection<OutboxRecord>(OUTBOX_COLLECTION).findOne(
            {
              deliveredAt: { $exists: false },
              failedAt: { $exists: false },
            },
            { sort: { nextAttemptAt: 1 }, projection: { nextAttemptAt: 1 } },
          );
          // A future retry needs a due-time wakeup even when there are no further database changes.
          if (next) this.arm(next.nextAttemptAt.getTime() - Date.now());
        }
      } catch (error) {
        if (!this.stopping) {
          this.logger.error(error, { message: 'Outbox scan failed; retrying.' });
          this.arm(1000);
        }
      }
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.controller.abort();
    clearTimeout(this.timer);
    await this.stream?.close();
    await this.watching;
    await this.dispatch;
  }
}
