# Resource authorization scopes

This document defines the authorization rules for projects that use resource-scoped access. See
[authentication and access control](auth.md) for the broader model and [scope implementation guidance](../development/auth-scopes.md)
for schemas, database queries and migrations. Project permissions and UI mappings belong in the
[access control inventory](../inventory/access-control-inventory.md).

## Scope identity and matching

A resource scope identifies a logical authorization target by its resource type and canonical resource ID. Scope
identity is independent of a resource's storage ID; resource IDs are immutable and compared exactly. Applications
define canonical IDs for their resource types, including external identities.

A role assignment grants a permission within one scope. A resource is accessible when one assignment grants the
permission and matches one of the resource's trusted scopes. Multiple scope references therefore mean “any matching
scope.” They do not enforce additional boundaries: rules such as tenant membership need separate checks.

Application code derives scopes from trusted relationships and authorizes changes to scope membership. Scope metadata
is internal authorization data and must not be exposed in public API responses. Object-level checks and collection
queries must enforce the same visibility rules.
