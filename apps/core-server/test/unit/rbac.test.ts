import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import type { Principal } from '../../src/auth/rbac';
import { can, scopeFilter, withScope } from '../../src/auth/rbac';

describe('resource scope policy', () => {
  it('matches resource type and id, accepts trusted ancestor targets, and preserves caller query constraints', () => {
    const parent = new ObjectId().toHexString();
    const child = new ObjectId().toHexString();
    const principal: Principal = {
      _id: new ObjectId(),
      authIssuer: 'issuer',
      authSubject: 'subject',
      sessionId: new ObjectId(),
      name: 'user',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
      roleAssignments: [{ role: 'admin', scope: { kind: 'resource', resourceType: 'parent', resourceId: parent } }],
    };
    expect(can(principal, 'settings:update', [{ kind: 'resource', resourceType: 'child', resourceId: parent }])).toBe(
      false,
    );
    expect(
      can(principal, 'settings:update', [
        { kind: 'resource', resourceType: 'child', resourceId: child },
        { kind: 'resource', resourceType: 'parent', resourceId: parent },
      ]),
    ).toBe(true);
    expect(can(principal, 'settings:update')).toBe(false);
    const filter = { $or: [{ value: 'A' }, { value: 'B' }] };
    expect(withScope(filter, scopeFilter(principal, 'settings:read', 'parent'))).toEqual({
      $and: [filter, { _authScopes: { $elemMatch: { resourceType: 'parent', resourceId: { $in: [parent] } } } }],
    });
  });
});
