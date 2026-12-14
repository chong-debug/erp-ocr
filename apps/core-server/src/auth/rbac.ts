import type { Permission, Role, RoleAssignment, ResourceScope, User } from '@erp-ocr/schema';
import type { ObjectId } from 'bson';

export type Principal = User & { sessionId: ObjectId };
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  admin: new Set([
    'audit:read',
    'documents:read',
    'documents:write',
    'settings:read',
    'settings:update',
    'users:create',
    'users:read',
    'users:update-profile',
    'users:update-role-assignment',
    'users:update-status',
    'users:delete',
  ]),
  viewer: new Set(['documents:read', 'settings:read']),
};
const grants = (a: RoleAssignment, permission: Permission) => ROLE_PERMISSIONS[a.role].has(permission);
/** Targets come from trusted application resource metadata, including any ancestors a project chooses to resolve. */
export function can(principal: Principal, permission: Permission, targets: readonly ResourceScope[] = []): boolean {
  return principal.roleAssignments.some(
    (a) =>
      grants(a, permission) &&
      (a.scope.kind === 'global' ||
        targets.some(
          (target) =>
            a.scope.kind === 'resource' &&
            a.scope.resourceType === target.resourceType &&
            a.scope.resourceId === target.resourceId,
        )),
  );
}
/** A MongoDB filter that limits documents to the caller's scopes; empty for a global grant. */
export type ScopeFilter =
  | Record<string, never>
  | { _authScopes: { $elemMatch: { resourceType: string; resourceId: { $in: string[] } } } };

/** Use alongside the same resource-type mapping as object checks. Global grants need no extra restriction. */
export function scopeFilter(principal: Principal, permission: Permission, resourceType: string): ScopeFilter {
  const assignments = principal.roleAssignments.filter((a) => grants(a, permission));
  if (assignments.some((a) => a.scope.kind === 'global')) return {};
  const ids = assignments.flatMap((a) =>
    a.scope.kind === 'resource' && a.scope.resourceType === resourceType ? [a.scope.resourceId] : [],
  );
  return { _authScopes: { $elemMatch: { resourceType, resourceId: { $in: ids } } } };
}
export const withScope = <T extends object>(filter: T, scope: ScopeFilter) => ({ $and: [filter, scope] });
