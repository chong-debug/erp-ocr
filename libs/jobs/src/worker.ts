import { Lifecycle } from '@jig-software/lifecycle';
import type { Logger } from '@jig-software/logger';
import type { Job } from 'agenda';

import { JobClient } from './client';
import { Schedule, type JobsConfig } from './config';
import { OutboxDispatcher } from './outbox';
import { JobTimeoutError, type Task, type TaskContext, type TaskOptions } from './task';

export class JobWorker extends Lifecycle {
  private client?: JobClient;
  private outbox?: OutboxDispatcher;
  private readonly active = new Set<AbortController>();

  constructor(
    protected override logger: Logger,
    private readonly config: JobsConfig,
    private readonly connect: () => Promise<JobClient>,
    private readonly guard: () => Promise<void>,
    private readonly configure: (worker: JobWorker, client: JobClient) => Promise<void>,
  ) {
    super();
    this.quiet = false;
  }

  define<T>(
    task: Task<T>,
    handler: (payload: T, context: TaskContext) => Promise<void>,
    options: TaskOptions = {},
  ): void {
    if (!this.client) throw new Error('Define handlers during worker configuration.');
    const timeoutMS = options.timeoutMS ?? 300_000;
    const lockLifetime = options.lockLifetimeMS ?? 600_000;
    if (lockLifetime <= timeoutMS) throw new Error('Job lock lifetime must exceed its execution timeout.');
    this.client.agenda.define(
      task.name,
      async (job: Job<{ key: string; payload: unknown }>) => {
        const controller = new AbortController();
        this.active.add(controller);
        const timer = setTimeout(() => controller.abort(new JobTimeoutError()), timeoutMS);
        const startedAt = Date.now();
        const metadata = { task: task.name, jobId: String(job.attrs._id) };
        try {
          this.logger.info('Job started.', metadata);
          await handler(task.schema.parse(job.attrs.data.payload), {
            jobId: metadata.jobId,
            signal: controller.signal,
          });
          controller.signal.throwIfAborted();
          this.logger.info('Job succeeded.', { ...metadata, durationMS: Date.now() - startedAt });
        } catch (error) {
          this.logger.error(error, { ...metadata, message: 'Job failed.' });
          throw error;
        } finally {
          clearTimeout(timer);
          this.active.delete(controller);
        }
      },
      {
        concurrency: options.concurrency ?? 1,
        lockLifetime,
        backoff: ({ attempt }) =>
          attempt >= (options.maxAttempts ?? 5)
            ? null
            : Math.round(Math.min(60_000, 1000 * 2 ** (attempt - 1)) * (0.75 + Math.random() * 0.5)),
      },
    );
  }

  /** One durable document per task/schedule identity; startup does not reset its due time. */
  async schedule<T>(task: Task<T>, id: string, schedule: Schedule | undefined, payload: T): Promise<void> {
    if (!this.client) throw new Error('Register schedules during worker configuration.');
    const key = `schedule:${id}`;
    const selection = { name: task.name, data: { key } };
    const filter = { name: task.name, 'data.key': key };
    if (!schedule) {
      await this.client.agenda.disable(selection);
      return;
    }
    schedule = Schedule.parse(schedule);
    const interval = schedule.kind === 'interval' ? schedule.everyMS : schedule.expression;
    const timezone = schedule.kind === 'cron' ? schedule.timezone : 'UTC';
    const job = this.client.agenda.create(task.name, { key, payload: task.schema.parse(payload) });
    job.repeatEvery(interval, { timezone, skipImmediate: true });
    if (!job.attrs.nextRunAt || job.attrs.failReason) throw new Error(`Invalid schedule ${id}.`);
    await job.unique(filter, { insertOnly: true }).save();
    // Reject implicit schedule changes rather than resetting due times while another replica is processing.
    const { jobs } = await this.client.agenda.queryJobs({ ...selection, limit: 1 });
    const existing = jobs[0];
    if (existing?.repeatInterval !== interval || existing?.repeatTimezone !== timezone) {
      throw new Error(`Schedule ${id} changed; disable/drain workers and remove its job before replacing it.`);
    }
    await this.client.agenda.enable(selection);
  }

  override async onStart(): Promise<void> {
    await this.guard();
    try {
      this.client = await this.connect();
      await this.configure(this, this.client);
      await this.client.agenda.start();
      this.outbox = new OutboxDispatcher(this.client, this.config, this.logger);
      await this.outbox.start();
      this.logger.info('Worker ready.');
    } catch (error) {
      await this.outbox?.stop();
      await this.client?.agenda.stop();
      await this.client?.close();
      this.client = undefined;
      throw error;
    }
  }

  override async onStop(): Promise<void> {
    await this.outbox?.stop();
    if (this.client) {
      const result = await this.client.agenda.drain({ timeout: this.config.shutdownTimeoutMS, closeConnection: false });
      if (result.timedOut) {
        for (const controller of this.active) controller.abort(new Error('Worker shutdown.'));
        this.logger.warn('Worker drain timed out; process must exit for outstanding work to recover.', result);
      }
      await this.client.close();
      this.client = undefined;
    }
  }
}
