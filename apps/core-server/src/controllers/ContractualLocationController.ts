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
        createContractualLocation: {
          middlewares: [requirePermission('documents:write')],
          handler: (init) => this.contractualLocationProvider.create(init),
        },
        getContractualLocations: {
          middlewares: [requirePermission('documents:read')],
          handler: ({ contract }) => this.contractualLocationProvider.find(contract),
        },
        getLocationGroups: {
          middlewares: [requirePermission('documents:read')],
          handler: (query) => this.contractualLocationProvider.getLocationGroups(query),
        },
        updateContractualLocation: {
          middlewares: [requirePermission('documents:write')],
          handler: (_id, patch) => this.contractualLocationProvider.update(_id, patch),
        },
        confirmContractualLocations: {
          middlewares: [requirePermission('documents:write')],
          handler: ({ contract }) => this.contractualLocationProvider.confirm(contract),
        },
      }),
    );
  }
}
