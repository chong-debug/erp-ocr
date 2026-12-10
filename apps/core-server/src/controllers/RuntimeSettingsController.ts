import { runtimeSettingsContr } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePermission } from '../auth/accessControl';
import { RuntimeSettingsService } from '../providers';

export class RuntimeSettingsController extends Controller {
  @Inject()
  declare private runtimeSettingsServ: RuntimeSettingsService;

  constructor() {
    super();
    this.implement(runtimeSettingsContr, (r) =>
      r.handlers({
        getRuntimeSettings: {
          middlewares: [requirePermission('settings:read')],
          handler: () => this.runtimeSettingsServ.current(),
        },
        patchRuntimeSettings: {
          middlewares: [requirePermission('settings:update')],
          handler: (patch) => this.runtimeSettingsServ.update(patch),
        },
      }),
    );
  }
}
