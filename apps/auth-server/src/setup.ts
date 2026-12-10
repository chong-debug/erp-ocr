import { AUTH_MIGRATIONS } from '@erp-ocr/db/migrations';
import { LoggerDI } from '@jig-software/logger-di';
import { WinstonLogger } from '@jig-software/logger-winston';
import { container, Provider, ProviderLike } from '@jig-software/mini-di';

import { App } from './App';
import { LocalAuthProvider } from './auth/LocalAuthProvider';
import { WinstonLoggerParamsFactory } from './config';
import { loadControllers } from './controllers';
import {
  AuthService,
  AuthAuditService,
  DbServices,
  LoginThrottleService,
  MIGRATION_SET,
  MigrationService,
  SessionService,
  TokenService,
  WebService,
} from './providers';
import { JobService } from './providers/JobService';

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
    Provider.value(MIGRATION_SET, AUTH_MIGRATIONS),
    MigrationService,
    WebService,
    LocalAuthProvider,
    AuthService,
    AuthAuditService,
    TokenService,
    SessionService,
    LoginThrottleService,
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
