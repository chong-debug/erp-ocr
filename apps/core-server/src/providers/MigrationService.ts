import type { MigrationSet } from '@erp-ocr/migrate';
import { checkMigrated } from '@erp-ocr/migrate';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { MongoClient } from 'mongodb';

import { AppConfig } from '../config';

/** The startup guard: the database must have run exactly the migrations of this release (the migrator runs them). */
export const MIGRATION_SET = Symbol('MigrationSet');

export class MigrationService {
  @Inject(MIGRATION_SET)
  declare private set: MigrationSet;

  @Inject()
  declare private appConfig: AppConfig;

  @Inject(MONGO_CLIENT())
  declare private mongoClient: MongoClient;

  @Inject()
  declare private logger: Logger;

  constructor() {
    this.logger.setTag(this.constructor.name);
  }

  /**
   * At startup, before anything else touches the data. Throws while a migration of this release has not run, or the
   * database has one a newer release ran: Lifecycle logs it and retries every 5 s (see `App.onStart`), so running the
   * migrator meanwhile lets the server start without a restart. An empty database is recorded as a baseline.
   */
  async ensureMigrated(): Promise<void> {
    const db = this.mongoClient.db(this.appConfig.databaseName);
    const { baseline, version } = await checkMigrated(db, this.set);
    if (baseline.length) {
      this.logger.info('Empty database: recorded every migration as a baseline, with nothing to migrate.', {
        migrations: baseline,
        version,
      });
    }
  }
}
