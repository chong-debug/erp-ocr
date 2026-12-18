# Access control inventory

This is the starting access inventory for this project and derived projects; update it alongside feature changes. See the
[auth overview](../design/auth.md) for the authorization model. Unless noted otherwise, paths use the default `/api/v1` prefix
and belong to core-server.

## Roles

### `admin`

- `settings:read`
- `settings:update`
- `audit:read`
- `users:create`
- `users:read`
- `users:update-profile`
- `users:update-role-assignment`
- `users:update-status`
- `users:delete`
- `documents:read`
- `documents:write`

### `viewer`

- `settings:read`
- `documents:read`

A role assigned at resource scope does not satisfy a global requirement.

## Permissions

### Settings

| Permission        | Capability                                                                      | Endpoints                                                                                              | Web-client page                                                   | Scope  |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ------ |
| `settings:read`   | Read runtime settings                                                           | `GET /api/v1/runtime-settings`                                                                         | Not implemented                                                   | Global |
| `settings:update` | Update runtime settings, including the FS251 vision model and the tender models | `PATCH /api/v1/runtime-settings`<br>`PUT /api/v1/fs251/vision/model`<br>`PUT /api/v1/tender/ai/models` | `/contracts/:contractId/fs251`<br>`/contracts/:contractId/tender` | Global |

### Users

| Permission                     | Capability                                               | Endpoints                                                                        | Web-client page | Scope  |
| ------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------- | ------ |
| `users:create`                 | Create a local account and application profile           | `POST /api/v1/users/local`                                                       | Not implemented | Global |
| `users:read`                   | List users and read a profile with safe account metadata | `GET /api/v1/users/`<br>`GET /api/v1/users/:userId`                              | Not implemented | Global |
| `users:update-profile`         | Change profile name                                      | `PATCH /api/v1/users/:userId`                                                    | Not implemented | Global |
| `users:update-role-assignment` | Replace the complete role-assignment set                 | `PUT /api/v1/users/:userId/role-assignments`                                     | Not implemented | Global |
| `users:update-status`          | Activate or deactivate a user                            | `POST /api/v1/users/:userId/activate`<br>`POST /api/v1/users/:userId/deactivate` | Not implemented | Global |
| `users:delete`                 | Permanently delete a user and linked auth account        | `DELETE /api/v1/users/:userId`                                                   | Not implemented | Global |

### Documents

`documents:read` and `documents:write` are granted to roles but no endpoint currently requires them. Service-contract,
location, tender, FS251 and user-file endpoints need only a login; see
[routes without application permissions](#routes-without-application-permissions). They stay defined so that recorded
authorization-denial events that name them remain valid.

### Audit

| Permission   | Capability                                              | Endpoints                                                                        | Web-client page | Scope                                             |
| ------------ | ------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------- | ------------------------------------------------- |
| `audit:read` | List and count business audit records                   | `GET /api/v1/audit/business`<br>`GET /api/v1/audit/business/-/count`             | Not implemented | Global or resource-scoped; filtered by visibility |
| `audit:read` | List and count authentication and account audit records | `GET /api/v1/audit/authentication`<br>`GET /api/v1/audit/authentication/-/count` | Not implemented | Global                                            |
| `audit:read` | List and count authorization-denial records             | `GET /api/v1/audit/authorization`<br>`GET /api/v1/audit/authorization/-/count`   | Not implemented | Global or resource-scoped; filtered by visibility |

Newly created users have no role assignments. They may read their own profile but need grants for application
operations. User lifecycle operations preserve at least one active global administrator; deactivation and deletion
reject self-targeting. See [user administration](../../apps/core-server/README.md#administrator-user-lifecycle).

## Routes without application permissions

These routes use public access, session credentials or service credentials rather than a named permission.

| Access requirement                                | Endpoints                                                                                                                                                                                                                                                                                                                                                                               | Owner        | Web-client page                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------ |
| Public, submitted local credentials               | `POST /api/v1/auth/local/login`                                                                                                                                                                                                                                                                                                                                                         | Auth-server  | Not implemented                            |
| Refresh cookie                                    | `POST /api/v1/auth/refresh`<br>`POST /api/v1/auth/logout`                                                                                                                                                                                                                                                                                                                               | Auth-server  | Not implemented                            |
| Valid access token and active application profile | `GET /api/v1/auth/me`                                                                                                                                                                                                                                                                                                                                                                   | Core-server  | Not implemented                            |
| Logged-in user, any role                          | All methods under `/api/v1/service-contracts`, `/api/v1/contractual-locations`, `/api/v1/locations`, `/api/v1/certificates`, `/api/v1/tender`, `/api/v1/fs251` and `/api/v1/user-files`, except `PUT /api/v1/fs251/vision/model` and `PUT /api/v1/tender/ai/models`. The tender keyword list (`/api/v1/tender/keywords`) is shared by every contract and editable by any logged-in user | Core-server  | `/contracts`<br>`/contracts/:contractId/*` |
| Public verification keys                          | `GET /.well-known/jwks.json`                                                                                                                                                                                                                                                                                                                                                            | Auth-server  | No page required                           |
| Service key                                       | Account operations under `/api/v1/internal/accounts`, including maintenance deletion<br>`GET /api/v1/internal/audit/authentication`<br>`GET /api/v1/internal/audit/authentication/-/count`                                                                                                                                                                                              | Auth-server  | Server-only; no page                       |
| Public probes                                     | `GET /healthz`<br>`GET /api/v1/healthz`<br>`GET /readyz`<br>`GET /api/v1/readyz`                                                                                                                                                                                                                                                                                                        | Both servers | `/` displays core status                   |

## Extending this inventory

- Add each permission with its purpose, allowed roles and global/resource scope, including the resource type.
- Map every protected endpoint and page to its required permissions. Record ownership or tenant constraints separately.
- Include pages that expose several operations and distinguish viewing from editing or administrative actions.
- Enforce permissions in the app-server; page visibility is a user-experience aid, not an authorization boundary.
- Define project resource relationships and canonical scope identities using the [scope design](../design/auth-scopes.md).
