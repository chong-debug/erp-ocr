import { CORE_MIGRATIONS } from '@erp-ocr/db/migrations';
import 'reflect-metadata';
import { JobWorker, workerMain } from '@erp-ocr/jobs';
import { Logger } from '@jig-software/logger';
import { LoggerDI } from '@jig-software/logger-di';
import { WinstonLogger } from '@jig-software/logger-winston';
import { container, Provider } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import type { MongoClient } from 'mongodb';

import { AppConfig, appConfigProvider, WinstonLoggerParamsFactory } from './config';
import { AlsGeocoder } from './fs251/als';
import { OpenRouterService } from './fs251/openRouter';
import { Fs251PageReader } from './fs251/pageReader';
import { registerAuditRetention } from './jobs/auditRetention';
import { Fs251ExtractionHandler, registerFs251Extraction } from './jobs/fs251Extraction';
import { registerTenderExtraction, TenderExtractionHandler } from './jobs/tenderExtraction';
import { DbServices } from './providers/DbService';
import { Fs251RecordProvider } from './providers/Fs251RecordProvider';
import { JobService } from './providers/JobService';
import { MigrationService, MIGRATION_SET } from './providers/MigrationService';
import { ServiceContractProvider } from './providers/ServiceContractProvider';
import { TenderKeywordService } from './providers/TenderKeywordService';
import { TenderTemplateService } from './providers/TenderTemplateService';
import { UserFileProvider } from './providers/UserFileProvider';

workerMain(async () => {
  container.use(
    appConfigProvider(),
    LoggerDI.logger(WinstonLogger, { paramsFactory: WinstonLoggerParamsFactory }),
    ...DbServices,
    Provider.value(MIGRATION_SET, CORE_MIGRATIONS),
    MigrationService,
    JobService,
    UserFileProvider,
    ServiceContractProvider,
    Fs251RecordProvider,
    TenderKeywordService,
    TenderTemplateService,
    Fs251PageReader,
    OpenRouterService,
    AlsGeocoder,
    TenderExtractionHandler,
    Fs251ExtractionHandler,
  );
  const config = await container.resolve(AppConfig);
  const logger = await container.resolve(Logger);
  const jobService = await container.resolve(JobService);
  const migration = await container.resolve(MigrationService);
  const tenderExtraction = await container.resolve(TenderExtractionHandler);
  const fs251Extraction = await container.resolve(Fs251ExtractionHandler);
  const guard = () => migration.ensureMigrated();
  const client = () => jobService.get();
  const worker = new JobWorker(logger, config.jobs, client, guard, async (worker, client) => {
    await registerAuditRetention(worker, client.db, config.auditRetention, logger);
    registerTenderExtraction(worker, tenderExtraction);
    registerFs251Extraction(worker, fs251Extraction);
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
