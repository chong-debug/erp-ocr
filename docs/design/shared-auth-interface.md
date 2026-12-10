# Proposed shared authentication interface

This document records the proposed server-to-server interface for the auth-server broker. It is not yet an agreement
with the shared-auth service and is not an OAuth password-grant implementation. Browser redirect OAuth/OIDC login
remains a separate backlog item.

## Responsibilities

- The broker authenticates a user through an explicitly selected source (local by default) or shared auth, then issues
  its own application access JWT
  and refresh cookie. Core APIs trust the broker issuer and apply application-owned user status and permissions.
- Shared auth owns upstream account enablement and grant revocation. A rejected upstream refresh ends the matching
  broker session. Upstream website login state does not control the broker session.
- Each broker login receives an isolated upstream grant. Revoking a broker session must not end other application
  grants or the user's other login sessions.

## Proposed endpoints

All requests use HTTPS and authenticated server-to-server client credentials. No upstream credential or refresh token
is sent to the browser or core API.

| Request                                                 | Purpose                                                    |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| `POST /api/v1/sessions` with `{ username, password }`   | Verify credentials and create an isolated grant            |
| `POST /api/v1/sessions/refresh` with `{ refreshToken }` | Validate account/grant and rotate its opaque token         |
| `POST /api/v1/sessions/revoke` with `{ refreshToken }`  | Revoke the associated grant and all tokens derived from it |

Login and refresh return the same response:

```ts
interface SharedSession {
  subject: string;
  grantId: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  sessionExpiresAt: Date;
}
```

The subject and grant ID stay stable through refresh. `sessionExpiresAt` is absolute and never extends. The broker
caps its own configured absolute session lifetime at this upstream deadline. An upstream access JWT is not needed:
the broker uses the verified subject and issues its own application token.

## Required behavior to confirm upstream

- Refresh rejects disabled accounts, revoked grants and expired grants with `invalid_grant`.
- Revoke is idempotent and a spent refresh token still identifies its grant. It ends only that grant, including
  descendant refresh tokens; it does not log the user out of unrelated clients.
- Login and refresh support an `Idempotency-Key` scoped to client, operation and request payload. Repeating the same
  request within a bounded window returns the same outcome and rotated token; conflicting key reuse is rejected.
  The initial proposed retry window is 120 seconds and needs upstream agreement.
- Concurrent refreshes for a grant are serialized. Replaying a spent token outside a matching retry revokes its grant.
- Proposed failures: `401 invalid_client`; uniform `400 invalid_credentials`; `400 invalid_grant`;
  `429 rate_limited` with `Retry-After`; and `503 temporarily_unavailable` for transient service failure.
- Responses and logs never contain submitted passwords or bearer/refresh credentials.

The broker must retain upstream refresh credentials encrypted because it needs to submit them on refresh/revoke. It
must save a rotated token before responding to the browser, coordinate refresh with logout across instances, and
durably retry upstream revocation after transient failures. These storage and worker details belong to the future
shared adapter unit; the current implementation has no upstream adapter.
