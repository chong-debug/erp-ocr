import { locationContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { userPass } from '../auth/accessControl';
import { LocationProvider } from '../providers';

export class LocationController extends Controller {
  @Inject() declare private locationProvider: LocationProvider;

  constructor() {
    super();
    this.implement(locationContract, (r) =>
      r.middlewares(userPass).handlers({
        createLocation: {
          handler: (init) => this.locationProvider.create(init),
        },
        countLocations: {
          handler: (filter) => this.locationProvider.count(filter),
        },
        getLocations: {
          handler: (query) => this.locationProvider.find(query),
        },
        getLocation: {
          handler: (_id) => this.locationProvider.findOne(_id),
        },
        getLocationCertificates: {
          handler: (_id) => this.locationProvider.certificates(_id),
        },
      }),
    );
  }
}
