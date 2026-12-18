import { contractualLocationContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { userPass } from '../auth/accessControl';
import { ContractualLocationProvider } from '../providers';

export class ContractualLocationController extends Controller {
  @Inject() declare private contractualLocationProvider: ContractualLocationProvider;

  constructor() {
    super();
    this.implement(contractualLocationContract, (r) =>
      r.middlewares(userPass).handlers({
        createContractualLocation: {
          handler: (init) => this.contractualLocationProvider.create(init),
        },
        getContractualLocations: {
          handler: ({ contract }) => this.contractualLocationProvider.find(contract),
        },
        getLocationGroups: {
          handler: (query) => this.contractualLocationProvider.getLocationGroups(query),
        },
        getContractualLocation: {
          handler: (_id) => this.contractualLocationProvider.findOneOrFail(_id),
        },
        updateContractualLocation: {
          handler: (_id, patch) => this.contractualLocationProvider.update(_id, patch),
        },
        confirmContractualLocations: {
          handler: ({ contract }) => this.contractualLocationProvider.confirm(contract),
        },
      }),
    );
  }
}
