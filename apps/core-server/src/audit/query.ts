import type { AuditCountQuery } from '@erp-ocr/contract/shared';
import { forbidden } from '@erp-ocr/http';
import type { AuditEnvelope } from '@erp-ocr/schema';
import type { Filter } from 'mongodb';

import { ROLE_PERMISSIONS, type Principal } from '../auth/rbac';

export function auditFilter(query: AuditCountQuery, principal: Principal): Filter<AuditEnvelope> {
  const scopes = principal.roleAssignments
    .filter(({ role }) => ROLE_PERMISSIONS[role].has('audit:read'))
    .map(({ scope }) => scope);
  if (!scopes.length) throw forbidden();
  const filters: Filter<AuditEnvelope>[] = [];
  if (!scopes.some((scope) => scope.kind === 'global')) {
    filters.push({
      $or: scopes.flatMap((scope) =>
        scope.kind === 'resource'
          ? [
              {
                'visibility.kind': 'resource',
                'visibility.resourceType': scope.resourceType,
                'visibility.resourceId': scope.resourceId,
              },
            ]
          : [],
      ),
    });
  }
  if (query.operationId) filters.push({ operationId: query.operationId });
  const { from, to } = query;
  if (from || to) filters.push({ recordedAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } });
  if (query.actorIssuer) filters.push({ 'actor.kind': 'principal', 'actor.issuer': query.actorIssuer });
  if (query.actorSubject) filters.push({ 'actor.kind': 'principal', 'actor.subject': query.actorSubject });
  if (query.action) filters.push({ action: query.action });
  if (query.outcome) filters.push({ outcome: query.outcome });
  if (query.targetType) filters.push({ 'target.type': query.targetType });
  if (query.targetId) filters.push({ 'target.id': query.targetId });
  return filters.length ? { $and: filters } : {};
}
