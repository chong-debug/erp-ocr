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

| Permission        | Capability              | Endpoints                        | Web-client page | Scope  |
| ----------------- | ----------------------- | -------------------------------- | --------------- | ------ |
| `settings:read`   | Read runtime settings   | `GET /api/v1/runtime-settings`   | Not implemented | Global |
| `settings:update` | Update runtime settings | `PATCH /api/v1/runtime-settings` | Not implemented | Global |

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

| Permission        | Capability                                                                                                                                    | Endpoints                                                                                                                                                                                                                                                                                                                                                                                                                       | Web-client page                            | Scope  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------ |
| `documents:read`  | List service contracts, tender jobs, draft and contractual locations, and locations; read uploads                                             | `GET /api/v1/service-contracts`<br>`GET /api/v1/service-contracts/:_id`<br>`GET /api/v1/contractual-locations`<br>`GET /api/v1/contractual-locations/-/groups`<br>`GET /api/v1/locations`<br>`GET /api/v1/locations/-/count`<br>`GET /api/v1/tender/jobs`<br>`GET /api/v1/tender/jobs/:jobId/progress`<br>`GET /api/v1/tender/jobs/:jobId/draft-locations`<br>`GET /api/v1/user-files/:_id/content`                             | `/contracts`<br>`/contracts/:contractId/*` | Global |
| `documents:write` | Create service contracts; upload, correct, resume, delete and adopt tender jobs; add, update and confirm contractual locations; add locations | `POST /api/v1/service-contracts`<br>`POST /api/v1/contractual-locations`<br>`PATCH /api/v1/contractual-locations/:_id`<br>`POST /api/v1/contractual-locations/-/confirm`<br>`POST /api/v1/locations`<br>`POST /api/v1/tender/jobs`<br>`PATCH /api/v1/tender/jobs/:jobId/draft-locations`<br>`POST /api/v1/tender/jobs/:jobId/resume`<br>`DELETE /api/v1/tender/jobs/:jobId/progress`<br>`POST /api/v1/tender/jobs/:jobId/adopt` | `/contracts`<br>`/contracts/:contractId/*` | Global |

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

| Access requirement                                | Endpoints                                                                                                                                                                                  | Owner        | Web-client page          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------------------------ |
| Public, submitted local credentials               | `POST /api/v1/auth/local/login`                                                                                                                                                            | Auth-server  | Not implemented          |
| Refresh cookie                                    | `POST /api/v1/auth/refresh`<br>`POST /api/v1/auth/logout`                                                                                                                                  | Auth-server  | Not implemented          |
| Valid access token and active application profile | `GET /api/v1/auth/me`                                                                                                                                                                      | Core-server  | Not implemented          |
| Public verification keys                          | `GET /.well-known/jwks.json`                                                                                                                                                               | Auth-server  | No page required         |
| Service key                                       | Account operations under `/api/v1/internal/accounts`, including maintenance deletion<br>`GET /api/v1/internal/audit/authentication`<br>`GET /api/v1/internal/audit/authentication/-/count` | Auth-server  | Server-only; no page     |
| Public probes                                     | `GET /healthz`<br>`GET /api/v1/healthz`<br>`GET /readyz`<br>`GET /api/v1/readyz`                                                                                                           | Both servers | `/` displays core status |

## Extending this inventory

- Add each permission with its purpose, allowed roles and global/resource scope, including the resource type.
- Map every protected endpoint and page to its required permissions. Record ownership or tenant constraints separately.
- Include pages that expose several operations and distinguish viewing from editing or administrative actions.
- Enforce permissions in the app-server; page visibility is a user-experience aid, not an authorization boundary.
- Define project resource relationships and canonical scope identities using the [scope design](../design/auth-scopes.md).
