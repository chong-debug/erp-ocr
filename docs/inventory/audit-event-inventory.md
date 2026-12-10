# Audit event inventory

This is the starting event inventory for this project and derived projects. Maintain it as audit coverage changes; see
the [audit development guide](../development/audit.md) when adding coverage.
The [audit design](../design/audit.md) explains ownership, visibility and failure policy. The shared schemas own payloads.

| Action                         | Owner       | Description                                                                     | Visibility       |
| ------------------------------ | ----------- | ------------------------------------------------------------------------------- | ---------------- |
| `user.roles_changed`           | Core-server | A user's role assignments changed.                                              | Global           |
| `user.created`                 | Core-server | An application user profile was created.                                        | Global           |
| `auth.account_created`         | Auth-server | An authentication account was created for an application user.                  | Global           |
| `auth.account_deleted`         | Auth-server | An authentication account was deleted, including orphan-account cleanup.        | Global           |
| `user.name_changed`            | Core-server | A user's profile name changed.                                                  | Global           |
| `user.status_changed`          | Core-server | A user's status changed through administration or deletion.                     | Global           |
| `user.deleted`                 | Core-server | An application user profile was permanently deleted.                            | Global           |
| `auth.account_status_changed`  | Auth-server | An authentication account's status changed.                                     | Global           |
| `authorization.denied`         | Core-server | A request was denied for a permission and requested scopes.                     | Requested scopes |
| `auth.login_succeeded`         | Auth-server | A user signed in successfully.                                                  | Global           |
| `auth.login_failed`            | Auth-server | A sign-in attempt failed because credentials were invalid or throttled.         | Global           |
| `auth.logout`                  | Auth-server | An active session was ended by logout.                                          | Global           |
| `auth.session_revoked`         | Auth-server | A session was revoked because its account was deactivated, deleted or inactive. | Global           |
| `auth.refresh_replay_detected` | Auth-server | Reuse of a spent refresh token was detected and denied.                         | Global           |

Successful reads and normal successful refreshes are excluded; permission-denied reads produce authorization events. Session revocation covers account deactivation/deletion
and inactive-account validation during refresh; there is no standalone session-administration endpoint.
