import { locationContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePermission } from '../auth/accessControl';
import { LocationProvider } from '../providers';

export class LocationController extends Controller {
  @Inject() declare private locationProvider: LocationProvider;

  constructor() {
    super();
    this.implement(locationContract, (r) =>
      r.handlers({
        createLocation: {
          middlewares: [requirePermission('documents:write')],
          handler: (init) => this.locationProvider.create(init),
        },
        countLocations: {
          middlewares: [requirePermission('documents:read')],
          handler: (filter) => this.locationProvider.count(filter),
        },
        getLocations: {
          middlewares: [requirePermission('documents:read')],
          handler: (query) => this.locationProvider.find(query),
        },
      }),
    );
  }
}
