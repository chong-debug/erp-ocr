import { runtimeSettingsContr } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { assertPermission, userPass } from '../auth/accessControl';
import { RuntimeSettingsService } from '../providers';

export class RuntimeSettingsController extends Controller {
  @Inject()
  declare private runtimeSettingsServ: RuntimeSettingsService;

  constructor() {
    super();
    this.implement(runtimeSettingsContr, (r) =>
      r.middlewares(userPass).handlers({
        getRuntimeSettings: {
          handler: (ctx) => {
            assertPermission(ctx, 'settings:read');
            return this.runtimeSettingsServ.current();
          },
        },
        patchRuntimeSettings: {
          handler: (patch, ctx) => {
            assertPermission(ctx, 'settings:update');
            return this.runtimeSettingsServ.update(patch);
          },
        },
      }),
    );
  }
}
