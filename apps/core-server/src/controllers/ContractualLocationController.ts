import { contractualLocationContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePermission } from '../auth/accessControl';
import { ContractualLocationProvider } from '../providers';

export class ContractualLocationController extends Controller {
  @Inject() declare private contractualLocationProvider: ContractualLocationProvider;

  constructor() {
    super();
    this.implement(contractualLocationContract, (r) =>
      r.handlers({
        getContractualLocations: {
          middlewares: [requirePermission('documents:read')],
          handler: ({ contract }) => this.contractualLocationProvider.find(contract),
        },
        confirmContractualLocations: {
          middlewares: [requirePermission('documents:write')],
          handler: ({ contract }) => this.contractualLocationProvider.confirm(contract),
        },
      }),
    );
  }
}
