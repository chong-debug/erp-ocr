# Architecture

## Components and boundaries

The template's target topology is a web client calling auth-server and core-server through one public origin, backed by
a MongoDB replica set. A separate migrator runs database migrations before application requests are served. The web
client currently displays core-server's typed liveness and readiness status; product features are added only in derived
projects.

| Component          | Responsibility                                                            |
| ------------------ | ------------------------------------------------------------------------- |
| `apps/auth-server` | Broker identity sources, sessions, token signing and JWKS                 |
| `apps/core-server` | Koa API, DI, configuration, logging and lifecycle                         |
| `apps/web-client`  | React UI consuming typed REST contracts                                   |
| `apps/migrator`    | Run migration sets selected by typed configuration                        |
| `libs/schema`      | Document schemas and shared value types                                   |
| `libs/contract`    | Typed REST contracts; may depend on schemas                               |
| `libs/db`          | MongoDB repositories and the database's migration set                     |
| `libs/http`        | Generic HTTP plumbing                                                     |
| `libs/jobs`        | Durable scheduling, background execution and transactional enqueue intent |
| `libs/migrate`     | Generic migration runner, CLI, guard and authoring tools                  |

Schemas never import contracts. Schemas and contracts have no import-time registration or patching. Repositories
depend on schemas; clients consume contracts and schemas without importing backend infrastructure. Migration sets
belong to the database library so the migrator and API startup guard use the same list.

Project-specific schema definitions have dedicated files: [audit actions](../../libs/schema/src/auditEvent.ts),
[permissions](../../libs/schema/src/permission.ts), [roles](../../libs/schema/src/role.ts) and [users](../../libs/schema/src/user.ts). Extend these as the project
grows; reusable audit and authorization infrastructure remains separate.

Typed REST contracts are grouped under `libs/contract/src/auth`, `core` and `shared`, with matching package subpath
exports. The package root re-exports all groups for compatibility; services should import from the group they use.

## Settled template decisions

- Preserve the existing stack and supported majors from the [dependency version table](../../dependency-versions.json).
  Initialization selects concrete versions; subsequent frozen installs reproduce that selection. Internal
  `@jig-software/*` packages are expected.
- Name the root package with the workspace scope's name without `@` (for example, `template` for `@erp-ocr`); derive
  it from the selected package scope during initialization. By default, the project name supplies that scope; an
  optional scope override supports different organization and project names. Use the project name for Compose,
  database and deployment identities.
- Use `/api/v1` for the application API. Provide exact root `/healthz` and `/readyz` probes and typed equivalents
  under the API prefix, sharing handlers and response schemas. Liveness performs no dependency I/O; readiness
  reports MongoDB failure with HTTP 503. Preserve the migration startup guard.
- Use MongoDB 7 as a replica set, including development and integration tests. Ship no business collections or
  application migrations. Migration bookkeeping is infrastructure; generic emptiness detection must exclude it.
- Keep migrations transactional with their records, support dry runs, and refuse startup with pending or unknown
  migrations. The migrator is a separate app; production automatic migration defaults off.
- Run development apps on the host with an optional MongoDB replica set. Use a standalone Docker preview with its
  own nginx front door for packaged apps. Dev, preview and production have distinct Compose identities and data.
  See [deployment instructions](../../deploy/README.md).
- The web image serves static files through nginx. The site's reverse proxy routes broker login, refresh and logout to
  auth-server; `/api/v1/auth/me` and other application API requests go to core-server.
- Use private packages at `0.0.0`; release tags define the deployed system version and image metadata.
- Internal interfaces among components released together under one system tag may change in lockstep; compatibility
  with older revisions of those components is not required. Preserve compatibility for external consumers and persisted
  or queued data across deployments, or handle breaking changes through an explicit migration or cutover.

Authentication and scoped RBAC are template infrastructure. A separate auth-server is intended to broker local/shared
identity sources and issue application access tokens; core-server owns application users and scoped role assignments.
Auth data uses a separate `erp-ocr-auth` database by default; core application data stays in its own database.
The proposed shared-auth protocol is documented in [shared authentication interface](shared-auth-interface.md) and
requires upstream agreement. Derived projects define resource types and relationships. See [authentication design](auth.md).

Core authorizes administrator creation of local accounts and profiles; auth-server accepts the account operation
through a service-key-protected internal endpoint. Auth confirms account creation/recovery before core commits its
profile; each creation commits with its audit event in its owning database. The existing request UUID supports retries. See [authentication design](auth.md).

The [audit logging design](audit.md) defines reusable audit infrastructure, current coverage and planned extensions.
Core-server records profile and lifecycle changes transactionally, records authorization denials on a best-effort basis, and serves
business and authorization audit queries filtered by their visibility scopes.
Auth-server owns authentication audit records; core-server proxies its protected history with global audit access.

API error envelopes, service-owned error codes and frontend presentation are defined in [error handling](error-handling.md).

User-management UI, MQTT, Android, file storage, maps and project-specific business features remain outside the
template's scope.

Optional recipes provide project-specific source slices without expanding the default stack. The template keeps recipe
payloads in `recipes/`; initialization removes that catalog from derived projects, and a generic command fetches only a
selected recipe from the accepted alignment baseline. Recipe addition updates only declared files, Node dependency
entries and marked Compose service sections. Projects use Git to revert an addition; the recipe command does not
perform automatic removal. See [optional recipes](../development/recipes.md).

Database ownership and migration operation are described in [the migration guide](../operations/migrations.md)
and [the database library](../../libs/db/README.md). See [migration development](../development/migrations.md) for authoring.
The [core server README](../../apps/core-server/README.md) describes startup, root probe aliases, configuration and tests.

Service-owned worker entry points run independently from HTTP, using Agenda with MongoDB and a transactional outbox.
See [job development](../development/jobs.md) for task and delivery design and [job operations](../operations/jobs.md)
for worker operation and recovery.
