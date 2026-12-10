import { randomBytes } from 'crypto';

import { Db, MongoClient } from 'mongodb';

/**
 * Mongo the tests run against: `scripts/test.sh` locally, a mongod started by the workflow in CI. A single-member
 * replica set (migrations run in transactions), reached directly.
 */
export const MONGO_URL = process.env.TEST_MONGO_URL ?? 'mongodb://localhost:27137/?directConnection=true';

export interface TestDb {
  db: Db;
  /** Drops the database and disconnects. */
  close(): Promise<void>;
}

/** A database of its own for one test file. */
export async function openTestDb(): Promise<TestDb> {
  const client = await MongoClient.connect(MONGO_URL);
  const db = client.db(`template-migrate-test-${randomBytes(4).toString('hex')}`);
  return {
    db,
    async close() {
      await db.dropDatabase();
      await client.close();
    },
  };
}
