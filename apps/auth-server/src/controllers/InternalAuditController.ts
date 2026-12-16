import { internalAuditContract } from '@erp-ocr/contract/auth';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { AppConfig } from '../config';
import { requireServiceKey } from '../middlewares/requireServiceKey';
import { AuthAuditService } from '../providers/AuthAuditService';

export class InternalAuditController extends Controller {
  @Inject() declare private config: AppConfig;
  @Inject() declare private authAuditService: AuthAuditService;

  constructor() {
    super();
    const serviceKey = requireServiceKey(() => this.config.serviceKey);
    this.implement(internalAuditContract, (r) =>
      r.handlers({
        listAuthAudit: { middlewares: [serviceKey], handler: (query) => this.authAuditService.list(query) },
        countAuthAudit: { middlewares: [serviceKey], handler: (query) => this.authAuditService.count(query) },
      }),
    );
  }
}
