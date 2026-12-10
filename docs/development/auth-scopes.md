# Implementing resource authorization scopes

Follow the [scope design](../design/auth-scopes.md) for identity and matching rules. This guide covers the shared
schema and database practices.

## Represent and validate scopes

Store resource-side scope references as pairs of strings:

```ts
_authScopes: [
  { resourceType: 'project', resourceId: '507f1f77bcf86cd799439011' },
  { resourceType: 'stream', resourceId: 'device-42/telemetry' },
];
```

Use [`objectIdScopeId`](../../libs/schema/src/auth/authorization.ts) for ObjectId-backed IDs; it produces lowercase
24-character hexadecimal strings. Other resource types define their own canonical format. Use the shared
[`AuthScopes` schema](../../libs/schema/src/auth/authorization.ts) to validate references. It enforces nonempty,
bounded values and rejects duplicate pairs. An empty array permits no resource-scoped access; a permission-bearing
global grant can still authorize. Reject malformed references instead of silently dropping them.

Resource data may be persisted or runtime-only. Derive scope references from trusted relationships; runtime data can
reuse a persisted owner's scopes or use a server-managed runtime identity.

## Enforce scopes in reads and writes

- Exclude `_authScopes` from API response schemas and project it out of reads used to build API responses, including
  list and aggregation results.
- Keep object checks and database filters consistent with the any-match policy. Match `resourceType` and `resourceId`
  within the same array element with `$elemMatch`.
- Use [`rbac.ts`](../../apps/core-server/src/auth/rbac.ts) as the shared reference for matching grants and constructing
  scope filters.
- Authorize changes to a resource's scope membership. Enforce mandatory boundaries, such as tenant membership,
  separately from resource-scope matching.

For a tenant-scoped query filtered by resource type and ID and sorted by time, a candidate MongoDB index is
`{ tenantId: 1, '_authScopes.resourceType': 1, '_authScopes.resourceId': 1, measuredAt: -1 }`. Confirm index order against
query plans and workloads; avoid compound indexes containing another independent array field.

If a project already stores ObjectId-valued role assignments, convert them in a project-owned migration before
adopting string scope identities. Follow [migration development guidance](migrations.md) and the
[migration operations guide](../operations/migrations.md).
