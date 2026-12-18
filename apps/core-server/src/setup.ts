import { CORE_MIGRATIONS } from '@erp-ocr/db/migrations';
import { LoggerDI } from '@jig-software/logger-di';
import { WinstonLogger } from '@jig-software/logger-winston';
import { container, Provider, ProviderLike } from '@jig-software/mini-di';

import { App } from './App';
import { PrincipalResolver } from './auth/PrincipalResolver';
import { WinstonLoggerParamsFactory } from './config';
import { loadControllers } from './controllers';
import { OpenRouterService } from './fs251/openRouter';
import { Fs251PageReader } from './fs251/pageReader';
import {
  DbServices,
  UserService,
  MIGRATION_SET,
  MigrationService,
  RuntimeSettingsService,
  ContractualLocationProvider,
  LocationProvider,
  CertificateProvider,
  ServiceContractProvider,
  UserFileProvider,
  TenderJobProgressService,
  Fs251RecordProvider,
  Fs251JobProgressService,
  Fs251VisionService,
  TenderAiService,
  TenderKeywordService,
  TenderTemplateService,
  TokenService,
  WebService,
} from './providers';
import { AuditService } from './providers/AuditService';
import { AuthenticationAuditService } from './providers/AuthenticationAuditService';
import { AuthorizationAuditService } from './providers/AuthorizationAuditService';
import { JobService } from './providers/JobService';
import { OrphanAccountCleanupService } from './providers/OrphanAccountCleanupService';
import { ProvisioningService } from './providers/ProvisioningService';

export interface SetupOptions {
  config: ProviderLike;
  /** Additional DI bindings for tests or derived applications; may override defaults. */
  providers?: readonly ProviderLike[];
}

/** One app per DI container/module graph, as in the reference stack. */
export async function createApp({ config, providers = [] }: SetupOptions): Promise<App> {
  container.use(
    config,
    LoggerDI.logger(WinstonLogger, { paramsFactory: WinstonLoggerParamsFactory }),
    ...DbServices,
    JobService,
    Provider.value(MIGRATION_SET, CORE_MIGRATIONS),
    MigrationService,
    PrincipalResolver,
    TokenService,
    UserService,
    UserFileProvider,
    ServiceContractProvider,
    ContractualLocationProvider,
    LocationProvider,
    // The 新增 FS251 dialog reads its file with local OCR while the request waits.
    Fs251PageReader,
    CertificateProvider,
    TenderJobProgressService,
    TenderAiService,
    TenderKeywordService,
    TenderTemplateService,
    OpenRouterService,
    Fs251RecordProvider,
    Fs251JobProgressService,
    Fs251VisionService,
    ProvisioningService,
    OrphanAccountCleanupService,
    AuditService,
    AuthorizationAuditService,
    AuthenticationAuditService,
    RuntimeSettingsService,
    WebService,
    ...providers,
  );
  await loadControllers();
  const app = await container.create(App);
  // koa-di's stop removes the HTTP server's native listeners. Never stop its child before the first successful
  // start: a failed migration guard must be able to retry with that server's connection handler intact.
  app.on('change', (status) => {
    if (status === 'error' && app.koaApp.status === 'pending') app.unbind(app.koaApp);
    if (status === 'starting' || status === 'restarting') app.bind(app.koaApp);
  });
  return app;
}
