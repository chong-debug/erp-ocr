import { join } from 'node:path';

import { AUTH_MIGRATIONS } from '@erp-ocr/db/migrations';
import 'reflect-metadata';
import { JobWorker, workerMain } from '@erp-ocr/jobs';
import { ConfigDI } from '@jig-software/config-di';
import { Logger } from '@jig-software/logger';
import { LoggerDI } from '@jig-software/logger-di';
import { WinstonLogger } from '@jig-software/logger-winston';
import { container, Provider } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import type { MongoClient } from 'mongodb';

import { AppConfig, WinstonLoggerParamsFactory } from './config';
import { registerAuditRetention } from './jobs/auditRetention';
import { DbServices } from './providers/DbService';
import { JobService } from './providers/JobService';
import { MigrationService, MIGRATION_SET } from './providers/MigrationService';

workerMain(async () => {
  container.use(
    ConfigDI.config(AppConfig, { configPath: join(process.env.APP_VOLUMES_DIR || './volumes', 'config.json') }),
    LoggerDI.logger(WinstonLogger, { paramsFactory: WinstonLoggerParamsFactory }),
    ...DbServices,
    Provider.value(MIGRATION_SET, AUTH_MIGRATIONS),
    MigrationService,
    JobService,
  );
  const config = await container.resolve(AppConfig);
  const logger = await container.resolve(Logger);
  const jobService = await container.resolve(JobService);
  const migration = await container.resolve(MigrationService);
  const guard = () => migration.ensureMigrated();
  const client = () => jobService.get();
  const worker = new JobWorker(logger, config.jobs, client, guard, async (worker, client) => {
    await registerAuditRetention(worker, client.db, config.auditRetention, logger);
  });
  return {
    worker,
    client,
    guard,
    async close() {
      await jobService.close();
      await (await container.resolve<MongoClient>(MONGO_CLIENT())).close();
    },
  };
}).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
