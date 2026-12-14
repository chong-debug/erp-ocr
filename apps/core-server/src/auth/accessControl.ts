import { forbidden, unauthenticated } from '@erp-ocr/http';
import type { AuthorizationDeniedAuditEvent, Permission, ResourceScope } from '@erp-ocr/schema';
import type { Context, Middleware } from 'koa';

import { can, ROLE_PERMISSIONS } from './rbac';
import type { Principal } from './rbac';

declare module 'koa' {
  interface DefaultState {
    principal?: Principal;
    authorizationDenial?: Pick<AuthorizationDeniedAuditEvent, 'actor' | 'visibility' | 'target' | 'data'>;
  }
}
export function requirePrincipal(ctx: Context): Principal {
  const principal = ctx.state.principal;
  if (!principal) throw unauthenticated();
  return principal;
}
/** Use trusted resource metadata for targets; query/body parameters do not establish authorization scope. */
export function assertPermission(
  ctx: Context,
  permission: Permission,
  targets: readonly ResourceScope[] = [],
  target?: AuthorizationDeniedAuditEvent['target'],
): void {
  if (!can(requirePrincipal(ctx), permission, targets)) denyPermission(ctx, permission, targets, target);
}

export function denyPermission(
  ctx: Context,
  permission: Permission,
  targets: readonly ResourceScope[] = [],
  target?: AuthorizationDeniedAuditEvent['target'],
): never {
  const principal = requirePrincipal(ctx);
  const scopes = [
    ...new Map(targets.map((scope) => [JSON.stringify([scope.resourceType, scope.resourceId]), scope])).values(),
  ];
  ctx.state.authorizationDenial ??= {
    actor: { kind: 'principal', issuer: principal.authIssuer, subject: principal.authSubject, userId: principal._id },
    visibility: scopes.length === 1 ? scopes[0]! : { kind: 'global' },
    target,
    data: { permission, requestedScopes: scopes.length ? scopes : [{ kind: 'global' }] },
  };
  throw forbidden();
}

export function requireAuditPrincipal(ctx: Context): Principal {
  const principal = requirePrincipal(ctx);
  if (!principal.roleAssignments.some(({ role }) => ROLE_PERMISSIONS[role].has('audit:read')))
    denyPermission(ctx, 'audit:read');
  return principal;
}

/** Router-level gate: rejects unauthenticated requests. Handlers check their own permission with `assertPermission`. */
export const userPass: Middleware = (ctx, next) => {
  requirePrincipal(ctx);
  return next();
};
