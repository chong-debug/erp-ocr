import { internalAuditContr } from '@erp-ocr/contract/auth';
import type { AuditCountQuery, AuditListQuery } from '@erp-ocr/contract/shared';
import { badGateway, forbidden } from '@erp-ocr/http';
import { Inject } from '@jig-software/mini-di';
import { TRestClient } from '@jig-software/trest-client';

import { ROLE_PERMISSIONS, type Principal } from '../auth/rbac';
import { AppConfig } from '../config';

export class AuthenticationAuditService {
  @Inject() declare private config: AppConfig;

  async list(query: AuditListQuery, principal: Principal) {
    this.authorize(principal);
    const dispatcher = this.client().actions.listAuthAudit.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, page] = await dispatcher.dispatch(query).finally(() => clearTimeout(timeout));
    if (error) throw badGateway('Authentication audit history is unavailable.');
    return page;
  }

  async count(query: AuditCountQuery, principal: Principal) {
    this.authorize(principal);
    const dispatcher = this.client().actions.countAuthAudit.createDispatcher();
    const timeout = setTimeout(() => dispatcher.abort(), 10000);
    const [error, count] = await dispatcher.dispatch(query).finally(() => clearTimeout(timeout));
    if (error) throw badGateway('Authentication audit history is unavailable.');
    return count;
  }

  private authorize(principal: Principal) {
    if (
      !principal.roleAssignments.some(
        ({ role, scope }) => scope.kind === 'global' && ROLE_PERMISSIONS[role].has('audit:read'),
      )
    )
      throw forbidden();
  }

  private client() {
    const serviceKey = this.config.serviceKey;
    if (!serviceKey) throw badGateway('Authentication audit queries are not configured.');
    return new TRestClient(internalAuditContr, this.config.authServiceURL).use(async (ctx, next) => {
      ctx.request.headers = { ...ctx.request.headers, 'x-service-key': serviceKey };
      await next();
    });
  }
}
