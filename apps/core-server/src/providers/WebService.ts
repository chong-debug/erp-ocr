import { koaAppOptions } from '@erp-ocr/http';
import { KoaAppOptions, KoaDI } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { AppConfig } from '../config';

class KoaAppOptionsFactory {
  @Inject()
  declare private appConfig: AppConfig;

  create(): KoaAppOptions {
    return koaAppOptions(this.appConfig);
  }
}
export const WebService = KoaDI.root({ optionsFactory: KoaAppOptionsFactory });
