import { systemContract } from '@erp-ocr/contract/shared';
import { correlationId, errorHandler, rootAliases } from '@erp-ocr/http';
import { KOA_APP, KoaApp } from '@jig-software/koa-di';
import { LC, Lifecycle } from '@jig-software/lifecycle';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';

import { requirePrincipal } from './auth/accessControl';
import { PrincipalResolver } from './auth/PrincipalResolver';
import { AppConfig } from './config';
import { MigrationService, RuntimeSettingsService } from './providers';
import { AuthorizationAuditService } from './providers/AuthorizationAuditService';

export class App extends Lifecycle {
  @LC.bind
  @Inject(KOA_APP())
  declare koaApp: KoaApp;

  @Inject()
  declare private migrationService: MigrationService;

  @Inject()
  declare private runtimeSettingsService: RuntimeSettingsService;

  @Inject()
  declare private appConfig: AppConfig;

  @Inject()
  declare protected logger: Logger;

  @Inject() declare private principalResolver: PrincipalResolver;
  @Inject() declare private authorizationAuditService: AuthorizationAuditService;

  override async onStart() {
    // The lifecycle retries failures before starting its HTTP child. No application data is served prematurely.
    await this.migrationService.ensureMigrated();
    await this.runtimeSettingsService.ensureInitialized(this.appConfig.runtimeSettings);
    const prefix = this.appConfig.apiPrefix;
    const publicPaths = new Set(['/healthz', '/readyz', `${prefix}/healthz`, `${prefix}/readyz`]);
    this.koaApp
      .use(errorHandler(this.logger))
      .use(correlationId())
      .use(async (ctx, next) => {
        try {
          await next();
        } finally {
          await this.authorizationAuditService.record(ctx);
        }
      })
      .use(async (ctx, next) => {
        if ((ctx.path === prefix || ctx.path.startsWith(`${prefix}/`)) && !publicPaths.has(ctx.path)) {
          ctx.state.principal = await this.principalResolver.resolve(ctx);
          requirePrincipal(ctx);
        }
        await next();
      })
      .use(rootAliases(this.appConfig.apiPrefix, systemContract));
  }
}
