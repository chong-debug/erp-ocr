import { KoaDI } from '@jig-software/koa-di';
import { container } from '@jig-software/mini-di';

import { AuthController } from './AuthController';
import { InternalAccountController } from './InternalAccountController';
import { InternalAuditController } from './InternalAuditController';
import { SystemController } from './SystemController';

export async function loadControllers() {
  await container.create(KoaDI.controller(SystemController));
  await container.create(KoaDI.controller(AuthController));
  await container.create(KoaDI.controller(InternalAuditController));
  await container.create(KoaDI.controller(InternalAccountController));
}
