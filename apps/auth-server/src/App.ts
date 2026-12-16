import { systemContract } from '@erp-ocr/contract/shared';
import { correlationId, errorHandler, rootAliases } from '@erp-ocr/http';
import { KOA_APP, KoaApp } from '@jig-software/koa-di';
import { LC, Lifecycle } from '@jig-software/lifecycle';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';

import { AppConfig } from './config';
import { MigrationService } from './providers';
import { TokenService } from './providers/TokenService';

export class App extends Lifecycle {
  @LC.bind
  @Inject(KOA_APP())
  declare koaApp: KoaApp;

  @Inject()
  declare private migrationService: MigrationService;

  @Inject()
  declare private appConfig: AppConfig;

  @Inject()
  declare protected logger: Logger;

  @Inject() declare private tokenService: TokenService;

  override async onStart() {
    // The lifecycle retries failures before starting its HTTP child. No application data is served prematurely.
    await this.migrationService.ensureMigrated();
    await this.tokenService.ready();
    this.koaApp
      .use(errorHandler(this.logger))
      .use(correlationId())
      .use(async (ctx, next) => {
        if (ctx.path === '/.well-known/jwks.json' && ctx.method === 'GET') {
          ctx.type = 'application/jwk-set+json';
          ctx.body = await this.tokenService.jwks();
          return;
        }
        await next();
      })
      .use(rootAliases(this.appConfig.apiPrefix, systemContract));
  }
}
