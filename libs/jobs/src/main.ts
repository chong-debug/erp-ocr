import { parseArgs } from 'node:util';

import { ObjectId } from 'mongodb';

import { OUTBOX_COLLECTION, type JobClient } from './client';
import type { JobWorker } from './worker';

export interface WorkerRuntime {
  worker: JobWorker;
  client(): Promise<JobClient>;
  guard(): Promise<void>;
  close(): Promise<void>;
}

/** Shared worker process entry point and infrastructure-only recovery commands. */
export async function workerMain(create: () => Promise<WorkerRuntime>): Promise<void> {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean' },
      status: { type: 'boolean' },
      'retry-job': { type: 'string' },
      'retry-outbox': { type: 'string' },
    },
  });
  if (values.help) {
    console.info(
      'Usage: node dist/worker.mjs [--status | --retry-job ID | --retry-outbox ID]\nUses ./volumes/config.json. No arguments starts the worker. Recovery commands require infrastructure database access. Stop all owning workers before --retry-job.',
    );
    return;
  }
  if ([values.status, values['retry-job'], values['retry-outbox']].filter(Boolean).length > 1)
    throw new Error('Choose one recovery command.');
  const runtime = await create();
  if (values.status || values['retry-job'] || values['retry-outbox']) {
    try {
      await runtime.guard();
      const client = await runtime.client();
      if (values.status) {
        const result = await client.agenda.queryJobs({ limit: 100 });
        const jobs = result.jobs.map((job) => ({
          _id: job._id,
          name: job.name,
          state: job.state,
          nextRunAt: job.nextRunAt,
          lockedAt: job.lockedAt,
          failedAt: job.failedAt,
          failCount: job.failCount,
          lastFinishedAt: job.lastFinishedAt,
          disabled: job.disabled,
        }));
        const outbox = await client.db
          .collection(OUTBOX_COLLECTION)
          .aggregate([
            {
              $group: {
                _id: {
                  delivered: { $cond: ['$deliveredAt', true, false] },
                  failed: { $cond: ['$failedAt', true, false] },
                },
                count: { $sum: 1 },
              },
            },
          ])
          .toArray();
        console.info(JSON.stringify({ jobs, outbox }, null, 2));
      } else {
        const jobId = values['retry-job'];
        const raw = jobId ?? values['retry-outbox']!;
        if (!/^[a-fA-F0-9]{24}$/.test(raw)) throw new Error('Provide a 24-character hexadecimal ID.');
        if (jobId) {
          await client.retryFailedJob(raw);
        } else {
          const result = await client.db
            .collection(OUTBOX_COLLECTION)
            .updateOne(
              { _id: new ObjectId(raw), failedAt: { $exists: true }, deliveredAt: { $exists: false } },
              { $set: { attempts: 0, nextAttemptAt: new Date() }, $unset: { failedAt: '' } },
            );
          if (!result.matchedCount) throw new Error('No eligible failed outbox record found.');
        }
        console.info('Retry scheduled with the existing identity.');
      }
    } finally {
      await runtime.close();
    }
    return;
  }
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    runtime.worker
      .stop()
      .then(() => runtime.close())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          console.error(error);
          process.exit(1);
        },
      );
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  await runtime.worker.start();
}
