import { join } from 'node:path';

import { CORE_MIGRATIONS } from '@erp-ocr/db/migrations';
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
import { registerTenderExtraction, TenderExtractionHandler } from './jobs/tenderExtraction';
import { DbServices } from './providers/DbService';
import { JobService } from './providers/JobService';
import { MigrationService, MIGRATION_SET } from './providers/MigrationService';
import { UserFileProvider } from './providers/UserFileProvider';

workerMain(async () => {
  container.use(
    ConfigDI.config(AppConfig, { configPath: join(process.env.APP_VOLUMES_DIR || './volumes', 'config.json') }),
    LoggerDI.logger(WinstonLogger, { paramsFactory: WinstonLoggerParamsFactory }),
    ...DbServices,
    Provider.value(MIGRATION_SET, CORE_MIGRATIONS),
    MigrationService,
    JobService,
    UserFileProvider,
    TenderExtractionHandler,
  );
  const config = await container.resolve(AppConfig);
  const logger = await container.resolve(Logger);
  const jobServ = await container.resolve(JobService);
  const migration = await container.resolve(MigrationService);
  const tenderExtraction = await container.resolve(TenderExtractionHandler);
  const guard = () => migration.ensureMigrated();
  const client = () => jobServ.get();
  const worker = new JobWorker(logger, config.jobs, client, guard, async (worker, client) => {
    await registerAuditRetention(worker, client.db, config.auditRetention, logger);
    registerTenderExtraction(worker, tenderExtraction);
  });
  return {
    worker,
    client,
    guard,
    async close() {
      await jobServ.close();
      await (await container.resolve<MongoClient>(MONGO_CLIENT())).close();
    },
  };
}).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
