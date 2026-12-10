import { fork } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

import type { Logger } from '@jig-software/logger';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { JobClient, JOB_COLLECTION, OUTBOX_COLLECTION } from '../src/client';
import { JobsConfig } from '../src/config';
import type { Task } from '../src/task';
import { JobWorker } from '../src/worker';

const URL = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27139/?directConnection=true';
const logger: Logger = {
  setTag: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  http: vi.fn(),
  verbose: vi.fn(),
  debug: vi.fn(),
  silly: vi.fn(),
};
// General execution tests use fast polling; notification-specific tests exercise change streams separately.
const config = JobsConfig.parse({ notificationMode: 'polling', pollIntervalMS: 100 });
const task: Task<{ value: number }> = { name: 'test.work.v1', schema: z.strictObject({ value: z.number() }) };
let mongo: MongoClient;
const databases: Db[] = [];
const clients: JobClient[] = [];
const workers: JobWorker[] = [];

async function database() {
  const db = mongo.db(`template-jobs-test-${new ObjectId().toHexString()}`);
  databases.push(db);
  return db;
}
async function client(db: Db, options = config) {
  const result = await JobClient.connect(db, logger, options);
  clients.push(result);
  return result;
}
async function worker(db: Db, configure: (worker: JobWorker, client: JobClient) => Promise<void>, options = config) {
  const c = await client(db, options);
  const w = new JobWorker(
    logger,
    options,
    async () => c,
    async () => {},
    configure,
  );
  workers.push(w);
  await w.start();
  expect(w.status, String(w.error)).toBe('ready');
  return w;
}
async function until(check: () => Promise<boolean>, timeoutMS = 8000) {
  const end = Date.now() + timeoutMS;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Condition was not reached.');
    await delay(30);
  }
}

beforeAll(async () => {
  mongo = await MongoClient.connect(URL);
});
afterEach(async () => {
  for (const w of workers.splice(0)) await w.stop();
});
afterAll(async () => {
  for (const c of clients) await c.close();
  for (const db of databases) await db.dropDatabase();
  await mongo.close();
});

describe('durable jobs against a real replica set', () => {
  it.each(['changeStream', 'polling'] as const)(
    'discovers independently enqueued jobs with %s notifications',
    async (notificationMode) => {
      const db = await database();
      // A large polling setting is ignored in change-stream mode; notifications still wake the worker.
      const options = JobsConfig.parse({
        notificationMode,
        pollIntervalMS: notificationMode === 'changeStream' ? 60_000 : 100,
      });
      const producer = await client(db, options);
      expect(producer.agenda.hasNotificationChannel()).toBe(notificationMode === 'changeStream');
      await producer.enqueue(task, { value: 1 });
      const received: number[] = [];
      await worker(
        db,
        async (w) => {
          w.define(task, async ({ value }) => {
            received.push(value);
          });
        },
        options,
      );
      await until(async () => received.includes(1));
      await delay(150);
      const runAt = new Date(Date.now() + 500);
      await producer.enqueue(task, { value: 2 }, { runAt });
      await delay(100);
      expect(received).toEqual([1]);
      // Agenda 6.2.8 defaults to a 5s processEvery scan. Notifications beyond nextScanAt wait for that scan
      // (https://agenda.github.io/agenda/), so leave time for the fallback when a job is scheduled near its edge.
      await until(async () => received.includes(2), 8000);
      expect(received).toEqual([1, 2]);
    },
  );

  it.each(['changeStream', 'polling'] as const)(
    'dispatches startup backlog and new transactional intent using %s',
    async (notificationMode) => {
      const db = await database();
      const options = JobsConfig.parse({
        notificationMode,
        pollIntervalMS: notificationMode === 'changeStream' ? 60_000 : 100,
      });
      const producer = await client(db, options);
      const session = mongo.startSession();
      const received = new Set<number>();
      try {
        await session.withTransaction(async () => {
          await producer.enqueueInTransaction(task, { value: 0 }, session);
        });
        const w = await worker(
          db,
          async (w) => {
            w.define(task, async ({ value }) => {
              received.add(value);
            });
          },
          options,
        );
        await until(async () => received.has(0));
        // More than one dispatch batch must drain without waiting for another write or a polling tick.
        await session.withTransaction(async () => {
          for (let value = 1; value <= 101; value++) await producer.enqueueInTransaction(task, { value }, session);
        });
        await until(
          async () =>
            (await db.collection(OUTBOX_COLLECTION).countDocuments({ deliveredAt: { $exists: true } })) === 102,
        );
        expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(102);
        await w.stop();
        await session.withTransaction(async () => {
          await producer.enqueueInTransaction(task, { value: 102 }, session);
        });
        expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(102);
        expect(await db.collection(OUTBOX_COLLECTION).countDocuments({ deliveredAt: { $exists: false } })).toBe(1);
      } finally {
        await session.endSession();
      }
    },
  );

  it('reconnects and reconciles pending intent after outbox stream invalidation', async () => {
    const db = await database();
    const options = JobsConfig.parse({ pollIntervalMS: 60_000 });
    const producer = await client(db, options);
    let executed = false;
    const w = await worker(
      db,
      async (w) => {
        w.define(task, async () => {
          executed = true;
        });
      },
      options,
    );
    // Drop only this empty test-owned outbox to invalidate its cursor, then commit while the watch recovers.
    await db.collection(OUTBOX_COLLECTION).drop();
    await db.createCollection(OUTBOX_COLLECTION);
    const session = mongo.startSession();
    try {
      await session.withTransaction(async () => {
        await producer.enqueueInTransaction(task, { value: 1 }, session);
      });
      await until(async () => executed);
    } finally {
      await w.stop();
      await session.endSession();
    }
  });

  it('wakes for a deferred outbox retry in change stream mode without requiring a new enqueue', async () => {
    const db = await database();
    const options = JobsConfig.parse({ pollIntervalMS: 60_000 });
    const producer = await client(db, options);
    let executed = false;
    let restoreTransport: (() => void) | undefined;
    const w = await worker(
      db,
      async (w, c) => {
        const transport = vi.spyOn(c, 'deliver').mockRejectedValueOnce(new Error('transient delivery failure'));
        restoreTransport = () => transport.mockRestore();
        w.define(task, async () => {
          executed = true;
        });
      },
      options,
    );
    const session = mongo.startSession();
    try {
      await session.withTransaction(async () => {
        await producer.enqueueInTransaction(task, { value: 1 }, session);
      });
      await until(async () => executed);
      expect((await db.collection(OUTBOX_COLLECTION).findOne({}))?.attempts).toBe(1);
    } finally {
      await w.stop();
      restoreTransport?.();
      await session.endSession();
    }
  });

  it('commits enqueue intent with business data and rolls both back together', async () => {
    const db = await database();
    const c = await client(db);
    await db.createCollection('business');
    const session = mongo.startSession();
    try {
      await expect(
        session.withTransaction(async () => {
          await db.collection('business').insertOne({ value: 1 }, { session });
          await c.enqueueInTransaction(task, { value: 1 }, session);
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await db.collection('business').countDocuments()).toBe(0);
      expect(await db.collection(OUTBOX_COLLECTION).countDocuments()).toBe(0);
      await session.withTransaction(async () => {
        await db.collection('business').insertOne({ value: 2 }, { session });
        await c.enqueueInTransaction(task, { value: 2 }, session);
      });
      expect(await db.collection('business').countDocuments()).toBe(1);
      expect(await db.collection(OUTBOX_COLLECTION).countDocuments()).toBe(1);
      await expect(c.enqueueInTransaction(task, { value: 3 }, session)).rejects.toThrow('active transaction');
    } finally {
      await session.endSession();
    }
  });

  it('deduplicates concurrent dispatch and replay after execution but before outbox acknowledgement', async () => {
    const db = await database();
    const c = await client(db);
    const other = await client(db);
    const session = mongo.startSession();
    let id: ObjectId | undefined;
    try {
      await session.withTransaction(async () => {
        id = await c.enqueueInTransaction(task, { value: 7 }, session);
      });
    } finally {
      await session.endSession();
    }
    await Promise.all([c.dispatchOutbox(), other.dispatchOutbox()]);
    expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(1);
    let count = 0;
    await worker(db, async (w) => {
      w.define(task, async () => {
        count++;
      });
    });
    await until(async () => (await db.collection(JOB_COLLECTION).findOne({}))?.lastFinishedAt != null);
    // Simulate a successful delivery/execution whose acknowledgement was lost.
    await db.collection(OUTBOX_COLLECTION).updateOne({ _id: id }, { $unset: { deliveredAt: '' } });
    await Promise.all([c.dispatchOutbox(), other.dispatchOutbox()]);
    expect((await c.agenda.queryJobs({ name: task.name })).jobs[0]?.nextRunAt).toBeNull();
    expect(count).toBe(1);
    expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(1);
  });

  it('backs off failed dispatch, retains exhausted intent, and preserves the identity on recovery', async () => {
    const db = await database();
    const c = await client(db);
    const session = mongo.startSession();
    try {
      await session.withTransaction(async () => {
        await c.enqueueInTransaction(task, { value: 1 }, session);
      });
    } finally {
      await session.endSession();
    }
    await db.collection(OUTBOX_COLLECTION).updateOne({}, { $set: { attempts: 9 } });
    const failing = vi.spyOn(c, 'deliver').mockRejectedValueOnce(new Error('transport unavailable'));
    await c.dispatchOutbox();
    failing.mockRestore();
    const record = await db.collection(OUTBOX_COLLECTION).findOne({});
    expect(record?.attempts).toBe(10);
    expect(record?.failedAt).toBeInstanceOf(Date);
    await c.dispatchOutbox();
    expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(0);
    await db
      .collection(OUTBOX_COLLECTION)
      .updateOne({}, { $set: { attempts: 0, nextAttemptAt: new Date() }, $unset: { failedAt: '' } });
    await c.dispatchOutbox();
    expect((await db.collection(JOB_COLLECTION).findOne({}))?.data.key).toBe(`outbox:${record?._id.toHexString()}`);
  });

  it('lets only one of two workers execute a claimed job and respects deferred execution', async () => {
    const db = await database();
    const c = await client(db);
    let count = 0;
    let active = 0;
    let maxActive = 0;
    const configure = async (w: JobWorker) => {
      w.define(task, async () => {
        count++;
        active++;
        maxActive = Math.max(maxActive, active);
        await delay(100);
        active--;
      });
    };
    await Promise.all([worker(db, configure), worker(db, configure)]);
    const runAt = new Date(Date.now() + 500);
    const ids = await Promise.all([
      c.enqueue(task, { value: 1 }, { key: 'same', runAt }),
      c.enqueue(task, { value: 1 }, { key: 'same', runAt }),
    ]);
    expect(ids[0]).toBe(ids[1]);
    await delay(200);
    expect(count).toBe(0);
    await until(async () => count === 1 && active === 0);
    expect(maxActive).toBe(1);
  });

  it('retries failures, retains exhausted jobs, and resets attempts after success', async () => {
    const db = await database();
    const c = await client(db);
    let attempts = 0;
    await worker(db, async (w) => {
      w.define(
        task,
        async ({ value }) => {
          attempts++;
          if (value === 1 || attempts === 1) throw new Error('temporary failure');
        },
        { maxAttempts: 2 },
      );
    });
    await c.enqueue(task, { value: 2 });
    await until(async () => {
      const row = await db.collection(JOB_COLLECTION).findOne({ 'data.payload.value': 2 });
      return row?.lastFinishedAt != null && row?.failCount === 0;
    });
    expect(attempts).toBe(2);
    expect((await db.collection(JOB_COLLECTION).findOne({ 'data.payload.value': 2 }))?.failCount).toBe(0);
    await c.enqueue(task, { value: 1 });
    await until(
      async () => (await db.collection(JOB_COLLECTION).findOne({ 'data.payload.value': 1 }))?.failCount === 2,
    );
    expect((await db.collection(JOB_COLLECTION).findOne({ 'data.payload.value': 1 }))?.nextRunAt).toBeNull();
    expect(attempts).toBe(4);
  });

  it('reschedules failed work through Agenda while preserving its identity and failure budget', async () => {
    const db = await database();
    const c = await client(db);
    const failedWorker = await worker(db, async (w) => {
      w.define(
        task,
        async () => {
          throw new Error('failed attempt');
        },
        { maxAttempts: 1 },
      );
    });
    const id = await c.enqueue(task, { value: 1 });
    await until(async () => {
      const { jobs } = await c.agenda.queryJobs({ id });
      return jobs[0]?.failCount === 1 && !jobs[0]?.lockedAt;
    });
    await failedWorker.stop();
    await c.retryFailedJob(id);
    const { jobs } = await c.agenda.queryJobs({ id });
    expect(jobs[0]?.failCount).toBe(1);
    expect(jobs[0]?.nextRunAt).toBeInstanceOf(Date);
    expect(await db.collection(JOB_COLLECTION).findOne({ state: { $exists: true } })).toBeNull();
    await worker(db, async (w) => {
      w.define(task, async () => {});
    });
    await until(async () => {
      const { jobs } = await c.agenda.queryJobs({ id });
      return jobs[0]?.failCount === 0 && !jobs[0]?.lockedAt;
    });
    await expect(c.retryFailedJob(id)).rejects.toThrow('eligible failed job');
    expect((await c.agenda.queryJobs({ id })).total).toBe(1);
  });

  it('recovers a job after its worker is killed and its lock expires', async () => {
    const db = await database();
    const c = await client(db);
    const crashTask = { ...task, name: 'test.crash.v1' };
    await c.enqueue(crashTask, { value: 1 });
    const child = fork(new globalThis.URL('./fixtures/crash-worker.mjs', import.meta.url), [URL, db.databaseName], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    try {
      await once(child, 'message', { signal: AbortSignal.timeout(8000) });
      child.kill('SIGKILL');
      await once(child, 'exit');
      let recovered = false;
      await worker(db, async (w) => {
        w.define(
          crashTask,
          async () => {
            recovered = true;
          },
          { timeoutMS: 100, lockLifetimeMS: 250 },
        );
      });
      await until(async () => recovered);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  });

  it('keeps one recurring schedule across replicas/restarts and disables it explicitly', async () => {
    const db = await database();
    const configure = async (w: JobWorker) => {
      w.define(task, async () => {});
      await w.schedule(task, 'maintenance', { kind: 'interval', everyMS: 60_000 }, { value: 1 });
    };
    const first = await worker(db, configure);
    const original = await db.collection(JOB_COLLECTION).findOne({});
    await worker(db, configure);
    expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(1);
    expect((await db.collection(JOB_COLLECTION).findOne({}))?.nextRunAt).toEqual(original?.nextRunAt);
    await first.schedule(task, 'maintenance', undefined, { value: 1 });
    expect((await db.collection(JOB_COLLECTION).findOne({}))?.disabled).toBe(true);
  });

  it('accepts cron/timezone schedules and rejects invalid expressions before persistence', async () => {
    const db = await database();
    const w = await worker(db, async (w) => {
      w.define(task, async () => {});
    });
    await w.schedule(task, 'cron', { kind: 'cron', expression: '0 2 * * *', timezone: 'Asia/Hong_Kong' }, { value: 1 });
    expect((await db.collection(JOB_COLLECTION).findOne({}))?.repeatTimezone).toBe('Asia/Hong_Kong');
    await expect(
      w.schedule(task, 'invalid', { kind: 'cron', expression: 'bad expression', timezone: 'UTC' }, { value: 1 }),
    ).rejects.toThrow();
    expect(await db.collection(JOB_COLLECTION).countDocuments()).toBe(1);
  });

  it('drains active work on shutdown and leaves independent jobs durable', async () => {
    const db = await database();
    const c = await client(db);
    let finish!: () => void;
    let started = false;
    const w = await worker(db, async (w) => {
      w.define(task, async () => {
        started = true;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      });
    });
    await c.enqueue(task, { value: 1 });
    await until(async () => started);
    let stopped = false;
    const stop = w.stop().then(() => {
      stopped = true;
    });
    await delay(100);
    expect(stopped).toBe(false);
    finish();
    await stop;
    expect((await db.collection(JOB_COLLECTION).findOne({}))?.lastFinishedAt).toBeInstanceOf(Date);
  });
});
