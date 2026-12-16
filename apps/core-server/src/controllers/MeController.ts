import { meContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';

import { requirePrincipal } from '../auth/accessControl';

export class MeController extends Controller {
  constructor() {
    super();
    this.implement(meContract, (r) =>
      r.handlers({
        me: (ctx) => {
          const { sessionId: _sessionId, ...user } = requirePrincipal(ctx);
          return user;
        },
      }),
    );
  }
}
