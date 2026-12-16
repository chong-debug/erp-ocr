import { auditContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { assertPermission, requireAuditPrincipal, requirePrincipal } from '../auth/accessControl';
import { AuditService } from '../providers/AuditService';
import { AuthenticationAuditService } from '../providers/AuthenticationAuditService';
import { AuthorizationAuditService } from '../providers/AuthorizationAuditService';

export class AuditController extends Controller {
  @Inject() declare private auditService: AuditService;
  @Inject() declare private authorizationAuditService: AuthorizationAuditService;
  @Inject() declare private authenticationAuditService: AuthenticationAuditService;

  constructor() {
    super();
    this.implement(auditContract, (r) =>
      r.handlers({
        listAuthorizationAudit: (query, ctx) => this.authorizationAuditService.list(query, requireAuditPrincipal(ctx)),
        countAuthorizationAudit: (query, ctx) =>
          this.authorizationAuditService.count(query, requireAuditPrincipal(ctx)),
        listAuthenticationAudit: (query, ctx) => {
          assertPermission(ctx, 'audit:read');
          return this.authenticationAuditService.list(query, requirePrincipal(ctx));
        },
        countAuthenticationAudit: (query, ctx) => {
          assertPermission(ctx, 'audit:read');
          return this.authenticationAuditService.count(query, requirePrincipal(ctx));
        },
        listBusinessAudit: (query, ctx) => this.auditService.list(query, requireAuditPrincipal(ctx)),
        countBusinessAudit: (query, ctx) => this.auditService.count(query, requireAuditPrincipal(ctx)),
      }),
    );
  }
}
