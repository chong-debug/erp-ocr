import { Schedule, type Task, type TaskContext, type JobWorker } from '@erp-ocr/jobs';
import type { Logger } from '@jig-software/logger';
import type { Db } from 'mongodb';
import { z } from 'zod';
export const AuditRetentionConfig = z.strictObject({
  days: z.number().int().positive().max(365_000).optional(),
  schedule: Schedule.prefault({ kind: 'cron', expression: '0 0 * * *' }),
  batchSize: z.number().int().min(1).max(10_000).default(1000),
});
export type AuditRetentionConfig = z.infer<typeof AuditRetentionConfig>;

const auditRetentionTask: Task<Record<string, never>> = {
  name: 'audit.retention.v1',
  schema: z.strictObject({}),
};

/** Repeating this bounded deletion after interruption is safe. Equality at the cutoff is retained. */
export async function cleanupAudit(
  db: Db,
  config: AuditRetentionConfig,
  context: TaskContext,
  now = new Date(),
): Promise<number> {
  if (config.days === undefined) return 0;
  const cutoff = new Date(now.getTime() - config.days * 86_400_000);
  let deleted = 0;
  for (const name of ['auditEvents', 'authorizationAuditEvents']) {
    const collection = db.collection(name);
    while (true) {
      context.signal.throwIfAborted();
      const ids = await collection
        .find({ recordedAt: { $lt: cutoff } }, { projection: { _id: 1 }, signal: context.signal })
        .sort({ recordedAt: 1, _id: 1 })
        .limit(config.batchSize)
        .toArray();
      if (!ids.length) break;
      context.signal.throwIfAborted();
      const result = await collection.deleteMany(
        { _id: { $in: ids.map((row) => row._id) }, recordedAt: { $lt: cutoff } },
        { timeoutMS: 10_000 },
      );
      deleted += result.deletedCount;
    }
  }
  return deleted;
}

/** The owning worker supplies its database and retention policy. */
export async function registerAuditRetention(
  worker: JobWorker,
  db: Db,
  config: AuditRetentionConfig,
  logger: Logger,
): Promise<void> {
  worker.define(auditRetentionTask, async (_, context) => {
    const deleted = await cleanupAudit(db, config, context);
    logger.info('Audit retention completed.', { deleted });
  });
  await worker.schedule(
    auditRetentionTask,
    'audit-retention',
    config.days === undefined ? undefined : config.schedule,
    {},
  );
}
