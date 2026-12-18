import { KoaDI } from '@jig-software/koa-di';
import { container } from '@jig-software/mini-di';

import { AuditController } from './AuditController';
import { CertificateController } from './CertificateController';
import { ContractualLocationController } from './ContractualLocationController';
import { Fs251Controller } from './Fs251Controller';
import { LocationController } from './LocationController';
import { MeController } from './MeController';
import { RuntimeSettingsController } from './RuntimeSettingsController';
import { ServiceContractController } from './ServiceContractController';
import { SystemController } from './SystemController';
import { TenderController } from './TenderController';
import { UserController } from './UserController';
import { UserFileController } from './UserFileController';

export async function loadControllers() {
  await container.create(KoaDI.controller(SystemController));
  await container.create(KoaDI.controller(MeController));
  await container.create(KoaDI.controller(UserController));
  await container.create(KoaDI.controller(AuditController));
  await container.create(KoaDI.controller(RuntimeSettingsController));
  await container.create(KoaDI.controller(ServiceContractController));
  await container.create(KoaDI.controller(ContractualLocationController));
  await container.create(KoaDI.controller(LocationController));
  await container.create(KoaDI.controller(CertificateController));
  await container.create(KoaDI.controller(TenderController));
  await container.create(KoaDI.controller(UserFileController));
  await container.create(KoaDI.controller(Fs251Controller));
}
