import { randomUUID } from 'node:crypto';

import { MongoClient } from 'mongodb';
import { expect, it } from 'vitest';

import { AuditRetentionConfig, cleanupAudit } from '../../src/jobs/auditRetention';
import { MONGO_URL } from './testApi';

it('retention is disabled by default and preserves cutoff equality and newer records across batches', async () => {
  const client = await MongoClient.connect(MONGO_URL);
  const db = client.db(`template-retention-test-${randomUUID()}`);
  try {
    const now = new Date('2026-11-15T00:00:00Z');
    const cutoff = new Date('2026-11-14T00:00:00Z');
    const names = ['auditEvents', 'authorizationAuditEvents'];
    for (const name of names)
      await db
        .collection(name)
        .insertMany([
          { recordedAt: new Date(cutoff.getTime() - 1) },
          { recordedAt: new Date(cutoff.getTime() - 2) },
          { recordedAt: cutoff },
          { recordedAt: now },
        ]);
    const context = { jobId: 'retention', signal: new AbortController().signal };
    expect(await cleanupAudit(db, AuditRetentionConfig.parse({}), context, now)).toBe(0);
    expect(await cleanupAudit(db, AuditRetentionConfig.parse({ days: 1, batchSize: 1 }), context, now)).toBe(
      names.length * 2,
    );
    for (const name of names) expect(await db.collection(name).countDocuments()).toBe(2);
    expect(await cleanupAudit(db, AuditRetentionConfig.parse({ days: 1 }), context, now)).toBe(0);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
