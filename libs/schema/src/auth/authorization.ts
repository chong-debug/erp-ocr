import type { ObjectId } from 'bson';
import { z } from 'zod';

import { Role } from '../role';

/** Canonical string identity for scopes backed by a MongoDB ObjectId. */
export const objectIdScopeId = (id: ObjectId): string => id.toHexString();

/** A grant limited to one resource, identified by its type and database ID. */
export const ResourceScope = z.strictObject({
  kind: z.literal('resource'),
  resourceType: z
    .string()
    .min(1)
    .max(128)
    .refine((value) => !value.includes('\0')),
  resourceId: z.string().min(1).max(512),
});
export type ResourceScope = z.infer<typeof ResourceScope>;

/** Resource-side references used by generic scoped list queries. */
export const AuthScope = ResourceScope.pick({ resourceType: true, resourceId: true });
export type AuthScope = z.infer<typeof AuthScope>;

export const AuthScopes = z
  .array(AuthScope)
  .refine(
    (scopes) =>
      new Set(scopes.map(({ resourceType, resourceId }) => JSON.stringify([resourceType, resourceId]))).size ===
      scopes.length,
    'Authorization scopes must be unique',
  );
export type AuthScopes = z.infer<typeof AuthScopes>;

/** Either application-wide access or access limited to one resource. */
export const Scope = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('global') }), ResourceScope]);
export type Scope = z.infer<typeof Scope>;

/** A role granted to an application user within a scope. */
export const RoleAssignment = z.strictObject({ role: Role, scope: Scope });
export type RoleAssignment = z.infer<typeof RoleAssignment>;
