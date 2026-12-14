import { serviceContractContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { userPass } from '../auth/accessControl';
import { ServiceContractProvider } from '../providers';

export class ServiceContractController extends Controller {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;

  constructor() {
    super();
    this.implement(serviceContractContract, (r) =>
      r.middlewares(userPass).handlers({
        createServiceContract: {
          handler: (serviceContractInit) => this.serviceContractProvider.create(serviceContractInit),
        },
        getServiceContracts: {
          handler: () => this.serviceContractProvider.find(),
        },
        getServiceContract: {
          handler: (_id) => this.serviceContractProvider.findOneOrFail(_id),
        },
      }),
    );
  }
}
