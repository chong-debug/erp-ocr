# Developing audit coverage

Follow the [audit design](../design/audit.md) for ownership, privacy, visibility and consistency rules. This guide
covers how to extend implementation; event payloads and request/response shapes remain owned by their schemas and
contracts.

## Add an event

1. Choose the owning service: core-server owns business and authorization events; auth-server owns authentication and
   account-administration events.
2. Define a typed, action-specific event in the appropriate [business](../../libs/schema/src/auditEvent.ts),
   [authentication](../../libs/schema/src/authAuditEvent.ts) or
   [authorization schema](../../libs/schema/src/authorizationAuditEvent.ts). Keep sensitive values out of payloads.
   Add or update contracts only when clients need a query or response for it.
3. Record the event with the owning service's established writer and context. Commit administrative changes and events
   in the same database transaction. Keep authentication/session and authorization-denial writes best effort, as
   described in the [design](../design/audit.md#consistency-and-recovery).
4. For scoped events, derive actor and visibility context from trusted server state. Apply the same visibility rules to
   event queries as to the underlying resources.

Current implementation examples:

- Core administrative event context and transactional writes: [`context.ts`](../../apps/core-server/src/audit/context.ts)
  and [`UserService.ts`](../../apps/core-server/src/providers/UserService.ts).
- Authentication event writer: [`AuthAuditService.ts`](../../apps/auth-server/src/providers/AuthAuditService.ts).
- Best-effort authorization-denial recording: [`AuthorizationAuditService.ts`](../../apps/core-server/src/providers/AuthorizationAuditService.ts).

## Add queries or event types

When exposing new history, update the owning [core](../../libs/contract/src/core/audit.ts) or
[auth contract](../../libs/contract/src/auth/audit.ts), query filtering and authorization, and the corresponding
controller. Authentication history remains owned by auth-server and is retrieved through its protected internal API.
Do not expose a query that bypasses event visibility rules.

Add tests for event creation, transaction or best-effort behavior, query filters, authorization visibility and failure
handling as applicable. Update the [audit event inventory](../inventory/audit-event-inventory.md) in the same change.
If a new collection needs retention cleanup, update its owning service's retention job and tests.
