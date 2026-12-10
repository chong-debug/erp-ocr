import { auditContr } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { assertPermission, requireAuditPrincipal, requirePrincipal } from '../auth/accessControl';
import { AuditService } from '../providers/AuditService';
import { AuthenticationAuditService } from '../providers/AuthenticationAuditService';
import { AuthorizationAuditService } from '../providers/AuthorizationAuditService';

export class AuditController extends Controller {
  @Inject() declare private auditServ: AuditService;
  @Inject() declare private authorizationAuditServ: AuthorizationAuditService;
  @Inject() declare private authenticationAuditServ: AuthenticationAuditService;

  constructor() {
    super();
    this.implement(auditContr, (r) =>
      r.handlers({
        listAuthorizationAudit: (query, ctx) => this.authorizationAuditServ.list(query, requireAuditPrincipal(ctx)),
        countAuthorizationAudit: (query, ctx) => this.authorizationAuditServ.count(query, requireAuditPrincipal(ctx)),
        listAuthenticationAudit: (query, ctx) => {
          assertPermission(ctx, 'audit:read');
          return this.authenticationAuditServ.list(query, requirePrincipal(ctx));
        },
        countAuthenticationAudit: (query, ctx) => {
          assertPermission(ctx, 'audit:read');
          return this.authenticationAuditServ.count(query, requirePrincipal(ctx));
        },
        listBusinessAudit: (query, ctx) => this.auditServ.list(query, requireAuditPrincipal(ctx)),
        countBusinessAudit: (query, ctx) => this.auditServ.count(query, requireAuditPrincipal(ctx)),
      }),
    );
  }
}
