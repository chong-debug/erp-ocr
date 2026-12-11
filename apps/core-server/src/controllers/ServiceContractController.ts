import { serviceContractContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePermission } from '../auth/accessControl';
import { ServiceContractProvider } from '../providers';

export class ServiceContractController extends Controller {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;

  constructor() {
    super();
    this.implement(serviceContractContract, (r) =>
      r.handlers({
        createServiceContract: {
          middlewares: [requirePermission('documents:write')],
          handler: (serviceContractInit) => this.serviceContractProvider.create(serviceContractInit),
        },
        getServiceContracts: {
          middlewares: [requirePermission('documents:read')],
          handler: () => this.serviceContractProvider.find(),
        },
        getServiceContract: {
          middlewares: [requirePermission('documents:read')],
          handler: (_id) => this.serviceContractProvider.findOneOrFail(_id),
        },
      }),
    );
  }
}
