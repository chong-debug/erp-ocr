# API error handling

## API contract policy

HTTP status carries the generic failure category. Generic HTTP failures have no application code. Services may return
stable application codes when clients need distinct behavior or localized copy. Preserve a code's meaning and never
reuse a retired value.

Error messages support diagnostics and command-line callers; clients should localize by application code or status
rather than display server prose as general UI copy. Keep code-specific details typed and free of secrets. The shared
error contracts define the response shapes and the service contracts own their code variants.

## Service-owned codes

Use `<service>.<condition>` identifiers: lowercase service namespace, followed by a `snake_case` condition. Name the
condition, not its status, endpoint, implementation or message. Core translates auth-owned codes when returning errors
from core endpoints; it does not leak another service's code as a core code. The current inventory is maintained in
[`docs/inventory/error-codes-inventory.md`](../inventory/error-codes-inventory.md).
