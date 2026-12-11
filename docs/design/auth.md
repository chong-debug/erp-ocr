# Authentication and access control

## Principles and identity sources

Auth-server is the application's identity broker: it verifies identity through an auth source and issues the
application's own access tokens. Core-server trusts that broker and decides what the identified user may do.
This keeps application permissions independent of where credentials are managed.

| Source      | Concept                                                                                                                           | Current support                                   |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Local auth  | Accounts and passwords belong to this deployment's auth-server.                                                                   | Implemented: username/password login.             |
| Shared auth | An upstream service manages identities shared across applications; auth-server brokers that identity into an application session. | Proposed interface only; adapter not implemented. |

Shared auth would still produce this broker's application tokens. Core-server would continue to use the broker's
issuer and application-owned permissions. The [shared-auth proposal](shared-auth-interface.md) defines the intended
upstream relationship; browser redirect OAuth/OIDC login is also future work.

A successful login establishes identity, but application access requires a separately provisioned, active application
profile linked by issuer and subject. Having an auth account alone grants no application access.

## Server responsibilities

| Concern             | Auth-server                                                       | App-server (`core-server`)                                              |
| ------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Identity            | Own accounts, local credentials and provider links; verify login. | Link the broker identity to an application user.                        |
| Sessions            | Own sessions, refresh tokens, logout and token signing.           | Validate access tokens using the broker's public keys.                  |
| Application access  | Supply a verified identity.                                       | Own profiles, active status, roles, permissions and resource scopes.    |
| User administration | Perform account operations through a protected internal API.      | Authorize administrator actions and coordinate account/profile changes. |
| Storage             | Separate auth database and private signing keys.                  | Application database; no credentials or private signing keys.           |

Core-server checks the current profile and role assignments on every protected request. Roles and permissions are
application data, rather than claims relied on from an access token. Account and profile operations cross two
databases and are retryable, rather than one atomic operation.

Internal account operations use a shared service key kept in server configuration. They must remain outside public
routing. Initial administrator provisioning and operational recovery are documented in the
[core-server README](../../apps/core-server/README.md#provisioning).

## Technologies

| Technology            | Purpose                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| JWT, RS256, `jose`    | Auth-server signs access tokens; core validates signature, token type, issuer, audience and expiry. |
| JWKS                  | Publish public verification keys without sharing private signing keys with core.                    |
| scrypt (Node crypto)  | Hash local passwords with a random salt; compare derived hashes using a timing-safe comparison.     |
| Opaque refresh tokens | Renew access without resubmitting a password; only token hashes are stored.                         |
| MongoDB               | Persist accounts and sessions separately from application profiles and role assignments.            |

Persist signing keys across auth-server restarts and instances so existing access tokens remain verifiable.
Local login also has persisted identity/IP throttling and uniform credential failure responses.

## Tokens and sessions

Login returns an access JWT in JSON and sets access and refresh cookies. Auth and application APIs share one public
origin for browser use.

| Feature           | Supported behavior                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bearer access     | Core accepts `Authorization: Bearer <access token>`; required for methods other than GET and HEAD.                                                                                  |
| Cookie access     | Core accepts the HttpOnly `access` cookie for GET and HEAD, including protected image/download URLs. A supplied Authorization header takes precedence, including when invalid.      |
| Cookie protection | Host-only access cookie scoped to the API prefix; refresh cookie scoped to auth endpoints. Both are HttpOnly, SameSite=Strict and Secure by default; local HTTP may disable Secure. |
| Refresh           | An HttpOnly refresh cookie renews access; each use rotates the opaque token. Replaying a spent token revokes the session. Clients must serialize refresh requests.                  |
| Session lifetime  | Absolute configurable deadline; refresh never extends it, and access-token expiry cannot exceed it.                                                                                 |
| Logout            | Ends refresh access and clears both cookies. An already issued access JWT remains valid until expiry.                                                                               |
| User deactivation | Core immediately denies a deactivated profile. Coordinated account deactivation revokes sessions; reactivation does not restore old tokens.                                         |

Read endpoints must not change state. Cookie-authenticated writes require a separate CSRF design before they can be
enabled. Clients handle expired access by refreshing and retrying; an image element cannot renew a session itself.

The web client keeps the access token in memory only and sends it as a Bearer token on every core request. A page
load, or a token within 30 seconds of expiry, renews it through one serialized refresh; a failed refresh or a 401
response ends the session and protected pages return to `/login`. Uploaded-file links rely on the access cookie.

## Application authorization

Role assignments grant a permission within either a global scope or a resource scope. One assignment must grant
both the permission and a matching scope. A scoped administrator has access only within that scope. Application code
defines trusted resource relationships; the template supplies no business resource hierarchy.

- [Access control inventory](../inventory/access-control-inventory.md): the starting permissions, roles, related endpoints and web-page coverage;
  derived projects extend this document with their own features.
- [Resource-scope design](auth-scopes.md): scope identities, trusted relationships and database filtering guidance.
- [Core-server operations](../../apps/core-server/README.md#administrator-account-creation): user provisioning and lifecycle behavior.

Password recovery, MFA, role catalog management and device identities are outside the current feature set.
