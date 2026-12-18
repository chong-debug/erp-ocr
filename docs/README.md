# Documentation guide

Choose a section by what you need to do. Documents are organized by reader and purpose.

## Agent and developer guidance

- [Agent instructions](../AGENTS.md): project-wide rules for coding agents.
- [Development](development/development.md): environment setup, checks, tests and local services.
- [Conventions](development/conventions.md): coding, testing, scripts, documentation and release practices.
- [Tech stack](development/tech-stack.md) and [dependency policy](development/dependencies.md): supported technologies and versions.
- [Agent tooling](development/agent-tooling.md) and [Windows and WSL skill setup](development/agent-skills-windows.md):
  project skills and tool setup.
- [Documentation standards](documentation.md): document ownership and writing rules.
- [Project discovery](development/project-discovery.md) and [template alignment](development/template-alignment.md): planning and template workflows.
- [Optional recipes](development/recipes.md): list and add source slices from the accepted template baseline.
- [Resource-scope implementation](development/auth-scopes.md): schema and database guidance for scoped access.
- [Audit development](development/audit.md): extending event recording and queries.
- [Job development](development/jobs.md): defining tasks, schedules and delivery guarantees.

## Architecture and system design

- [Architecture](design/architecture.md): components, boundaries and settled template decisions.
- [Authentication and access control](design/auth.md) and [resource scopes](design/auth-scopes.md): identity, sessions and authorization.
- [Audit logging](design/audit.md): event ownership, privacy, visibility and consistency.
- [API error handling](design/error-handling.md): response policy and stable application codes.
- [Tender location extraction](design/tender-extraction.md): from tender upload to a confirmed contract location list.
- [FS251 certificate extraction](design/fs251-extraction.md): from FS251 upload to records matched and reviewed against that list.
- [Porting to saferp](design/saferp-porting.md): every difference from saferp's stored data, endpoints and processes.
- [Shared authentication interface](design/shared-auth-interface.md): proposed upstream protocol; not an agreed or implemented integration.

## Operations

- [Account maintenance](operations/account-maintenance.md): preview and cleanup of unlinked authentication accounts.
- [Database migrations](operations/migrations.md): status checks and execution.
- [Background job operations](operations/jobs.md): worker configuration, recovery and infrastructure commands.
- [Deployment guide](../deploy/README.md): development, preview and production stacks, backups and account
  administration.
- [Release deployment](../deploy/prod/RELEASE.md): download, install, upgrade, verify and roll back a release bundle.
- See the [auth-server](../apps/auth-server/README.md), [core-server](../apps/core-server/README.md),
  [migrator](../apps/migrator/README.md) and [web-client](../apps/web-client/README.md) guides for component-specific
  setup and operation instructions.

## Inventories

These documents list current project coverage; update them when the corresponding implementation changes.

- [Inventory guide](inventory/README.md)
- [Access control](inventory/access-control-inventory.md)
- [Audit events](inventory/audit-event-inventory.md)
- [Error codes](inventory/error-codes-inventory.md)
- [Background jobs](inventory/job-inventory.md)

## Business requirements

The [`business/`](business) folder is reserved for standalone business requirements. It is empty in this template.
The design documents above describe system responsibilities and behavior; they are not a substitute for
user-confirmed product requirements. Record agreed user needs, scope, exclusions and acceptance criteria when a derived
project establishes its product direction.
