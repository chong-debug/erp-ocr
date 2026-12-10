import { MongoBackend, MongoChangeStreamNotificationChannel } from '@agendajs/mongo-backend';
import type { Logger } from '@jig-software/logger';
import { Agenda, Job } from 'agenda';
import { ObjectId, type ClientSession, type Db } from 'mongodb';

import type { JobsConfig } from './config';
import type { Task } from './task';

export const JOB_COLLECTION = '_jobs';
export const OUTBOX_COLLECTION = '_jobOutbox';
export const JOB_LOG_COLLECTION = '_jobLogs';

export interface OutboxRecord {
  _id: ObjectId;
  name: string;
  payload: unknown;
  runAt: Date;
  createdAt: Date;
  deliveredAt?: Date;
  attempts: number;
  nextAttemptAt: Date;
  failedAt?: Date;
}

class ConnectedMongoBackend extends MongoBackend {
  private connection?: Promise<void>;

  override connect(): Promise<void> {
    return (this.connection ??= super.connect());
  }
}

export class JobClient {
  readonly agenda: Agenda;
  private readonly backend: MongoBackend;

  private constructor(
    readonly db: Db,
    readonly logger: Logger,
    config: JobsConfig,
    backend: MongoBackend,
  ) {
    this.backend = backend;
    this.agenda = new Agenda({
      backend,
      notificationChannel:
        config.notificationMode === 'changeStream'
          ? new MongoChangeStreamNotificationChannel({ db, collection: JOB_COLLECTION })
          : undefined,
      name: `${process.pid}-${new ObjectId().toHexString()}`,
      // Agenda 6 always runs recovery scans; change-stream mode uses its own default cadence.
      processEvery: config.notificationMode === 'polling' ? config.pollIntervalMS : undefined,
      maxConcurrency: config.concurrency,
      lockLimit: config.concurrency,
      removeOnComplete: false,
    });
    this.agenda.on('error', (error) => logger.error(error, { message: 'Job infrastructure error.' }));
  }

  static async connect(db: Db, logger: Logger, config: JobsConfig): Promise<JobClient> {
    const backend = new ConnectedMongoBackend({
      mongo: db,
      collection: JOB_COLLECTION,
      logCollection: JOB_LOG_COLLECTION,
    });
    // Connect explicitly so connection/index failures reject before Agenda creates its ready promise.
    await backend.connect();
    const client = new JobClient(db, logger, config, backend);
    await client.agenda.ready;
    // Agenda 6.2.8 / @agendajs/mongo-backend 4.0.5: the official unique() guidance recommends
    // indexing its query fields: https://github.com/agenda/agenda#uniqueproperties-options
    // Agenda creates processing indexes; this unique index additionally enforces our submission identity.
    await db.collection(JOB_COLLECTION).createIndex(
      { name: 1, 'data.key': 1 },
      {
        unique: true,
        partialFilterExpression: { 'data.key': { $type: 'string' } },
        name: 'jobIdentity',
      },
    );
    await db.collection(OUTBOX_COLLECTION).createIndex({ deliveredAt: 1, failedAt: 1, nextAttemptAt: 1, _id: 1 });
    return client;
  }

  /** Persist independent work; a caller-supplied key deduplicates retried submissions for this task. */
  async enqueue<T>(task: Task<T>, payload: T, options: { key?: string; runAt?: Date } = {}): Promise<string> {
    return this.deliver(
      task.name,
      task.schema.parse(payload),
      `job:${options.key ?? new ObjectId().toHexString()}`,
      options.runAt ?? new Date(),
    );
  }

  /** Use inside the same transaction/client as the business write. Keep the returned identity for reconciliation. */
  async enqueueInTransaction<T>(
    task: Task<T>,
    payload: T,
    session: ClientSession,
    runAt = new Date(),
  ): Promise<ObjectId> {
    if (!session.inTransaction()) throw new Error('Transactional enqueue requires an active transaction.');
    const _id = new ObjectId();
    await this.db.collection<OutboxRecord>(OUTBOX_COLLECTION).insertOne(
      {
        _id,
        name: task.name,
        payload: task.schema.parse(payload),
        runAt,
        createdAt: new Date(),
        attempts: 0,
        nextAttemptAt: new Date(),
      },
      { session },
    );
    return _id;
  }

  /** Internal transport. insertOnly preserves completed jobs when dispatch acknowledgement was lost. */
  async deliver(name: string, payload: unknown, key: string, runAt: Date): Promise<string> {
    const job = this.agenda
      .create(name, { key, payload })
      .schedule(runAt)
      .unique({ name, 'data.key': key }, { insertOnly: true });
    await job.save();
    return String(job.attrs._id);
  }

  /** Reschedule one attempt without rewriting Agenda's failure state. All owning workers must be stopped. */
  async retryFailedJob(id: string): Promise<void> {
    const { jobs } = await this.agenda.queryJobs({ id, limit: 1 });
    const record = jobs[0];
    if (!record) throw new Error('No eligible failed job found.');
    const { state, ...attributes } = record;
    if (state !== 'failed' || attributes.lockedAt || !attributes.failCount) {
      throw new Error('No eligible failed job found; active or successful jobs cannot be retried.');
    }
    await new Job(this.agenda, attributes).enable().schedule(new Date()).save();
  }

  async dispatchOutbox(signal?: AbortSignal): Promise<number> {
    const collection = this.db.collection<OutboxRecord>(OUTBOX_COLLECTION);
    const records = await collection
      .find({ deliveredAt: { $exists: false }, failedAt: { $exists: false }, nextAttemptAt: { $lte: new Date() } })
      .sort({ _id: 1 })
      .limit(100)
      .toArray();
    for (const record of records) {
      if (signal?.aborted) return 0;
      try {
        await this.deliver(record.name, record.payload, `outbox:${record._id.toHexString()}`, record.runAt);
        await collection.updateOne({ _id: record._id }, { $set: { deliveredAt: new Date() } });
      } catch (error) {
        this.logger.error(error, { message: 'Outbox dispatch failed.' });
        const attempts = record.attempts + 1;
        await collection.updateOne(
          { _id: record._id, deliveredAt: { $exists: false }, attempts: record.attempts },
          {
            $set: {
              attempts,
              nextAttemptAt: new Date(Date.now() + Math.min(300_000, 1000 * 2 ** attempts)),
              ...(attempts >= 10 ? { failedAt: new Date() } : {}),
            },
          },
        );
      }
    }
    return records.length;
  }

  async close(): Promise<void> {
    await this.backend.disconnect();
  }
}
