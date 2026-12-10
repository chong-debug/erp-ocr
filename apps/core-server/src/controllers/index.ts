import { KoaDI } from '@jig-software/koa-di';
import { container } from '@jig-software/mini-di';

import { AuditController } from './AuditController';
import { MeController } from './MeController';
import { RuntimeSettingsController } from './RuntimeSettingsController';
import { SystemController } from './SystemController';
import { UserController } from './UserController';

export async function loadControllers() {
  await container.create(KoaDI.controller(SystemController));
  await container.create(KoaDI.controller(MeController));
  await container.create(KoaDI.controller(UserController));
  await container.create(KoaDI.controller(AuditController));
  await container.create(KoaDI.controller(RuntimeSettingsController));
}
