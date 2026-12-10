# Audit logging design

Core-server owns business and authorization events; auth-server owns authentication and account-administration events.
Each service stores its events in its own database. The [event inventory](../inventory/audit-event-inventory.md) lists
current coverage; shared schemas and contracts define event payloads and queries. See the
[development guide](../development/audit.md) for adding implementation coverage.

## Recording events

- Record the actor, action, target, visibility scope, outcome and relevant timestamps. Include an operation or request ID
  when it helps trace related work.
- Derive actor identity from trusted server context. Failed login events are anonymous and omit attempted usernames.
- Record only selected before-and-after values for administrative changes. Never capture whole requests or documents;
  exclude credentials, tokens, cookies and secrets.
- Use typed, action-specific events and keep ordinary application access append-only. This does not protect records from
  database administrators.

Each event has one visibility scope. Use global visibility when an event spans scopes and cannot be represented safely
within one scope. Authorization checks and audit queries must apply the same visibility rules; see the
[resource-scope design](auth-scopes.md).

## Event policy

Record completed administrative changes and denied authorization checks. Exclude ordinary reads, successful permission
checks and normal token refreshes. Record only meaningful authorized failures; invalid input, no-op requests and ordinary
conflicts do not produce administrative change events. See the [event inventory](../inventory/audit-event-inventory.md)
for implemented authentication events.

## Consistency and recovery

Commit administrative changes and their events in the same transaction in the owning database. Authentication/session
and denial events are best effort: an audit-write failure must not change the login or authorization result, and must be
reported operationally. There is no transaction across the core and auth databases.

Account provisioning creates or recovers the auth account before committing the core profile. If profile creation fails,
the account has no application access; retry with the original request ID and details. Do not automatically delete the
account because a concurrent retry may have linked it. Cross-service lifecycle operations are retryable desired-state
changes; retry the same action after interruption.

## Access

Core-server enforces permissions for public audit queries. Business and authorization history can be scoped;
authentication history requires global audit access and is retrieved through auth-server's protected internal API.
User-management permission does not grant audit access. The [access-control inventory](../inventory/access-control-inventory.md)
lists the required grants, and the [query contracts](../../libs/contract/src/core/audit.ts) define filters and responses.

## Retention

Retention runs through service workers and is disabled unless `auditRetention.days` is configured. Cleanup uses the
recorded timestamp; derived projects choose the retention period. See [retention job configuration](../inventory/job-inventory.md#audit-retention).
