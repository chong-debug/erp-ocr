# Agent instructions

Read before working:

- `docs/design/architecture.md`: components, dependency boundaries and settled decisions.
- `docs/development/tech-stack.md`: the stack and dependency policy. Do not add or swap libraries without the user.
- `docs/development/dependencies.md` and `dependency-versions.json`: supported majors, initialization and periodic version review.
- `docs/development/conventions.md`: coding, test, script and commit conventions.
- `docs/development/development.md`: setup, verification and service isolation.
- The `AGENTS.md` of each affected app, when present.
- When working on an installed recipe, read the guide listed under `postInstall` in `.template/recipes.json`, if present.
- `.agent-work/README.md`: the index of local task notes, then the handoff for the current task, when present.
- `.user-references/README.md`: the index of supplied material, when the task needs it and it is available.

When creating or changing committed documentation, follow the [documentation standards](docs/documentation.md),
including its writing checklist before finishing.

## Local material

- For local task notes and supplied material, follow [documentation standards](docs/documentation.md).
- Before starting Docker, local services or integration tests, record machine facts: existing Compose projects,
  shared services that must stay running, occupied ports, Node/pnpm/Docker versions and relevant network constraints.
  Use read-only commands first and ask only for facts the tools cannot establish. Store no credentials.
- Use distinct Compose projects, networks, databases, container names and free host ports. Recheck immediately before
  starting services. Never stop an unrelated service or remove its data.

## How we work

- When asked to start or migrate a product after initialization, follow `docs/development/project-discovery.md`. Finish discovery
  with a plan for review; begin implementation only when instructed to proceed with an agreed unit.
- Complete one reviewable unit, verify it and stop for user review. Commit or push only when explicitly asked.
- Preserve the agreed stack, supported dependency majors and architecture. Initialization selects concrete versions
  within the version table's majors. Review changes to supported majors explicitly; do not silently replace libraries
  or update an initialized project's lockfile outside the current task.
- Keep changes within the agreed scope. Treat any reference repository as read-only unless explicitly authorized otherwise.
- Run applicable checks in `docs/development/development.md` and the affected app's instructions. Read lint output: no warnings are allowed.
- Keep edited files formatted. Run `pnpm format` when needed; do not assume an agent-specific formatter hook is installed.

## Portability to saferp

erp-ocr's OCR work will move into saferp (`saferp-server`). Keep every change portable:

- Before adding or changing a record, contract or endpoint that saferp also has, compare it with saferp-server's
  `src/shared/schemas` and `src/shared/contracts`. Use saferp's collection, field and route names and types, including
  `groupId` and its references by ID (contacts, teams, organizations), not printed text.
- Put OCR-only data in optional fields added to saferp's shape, so each app can read the other's records.
- Read saferp's databases only to check shapes and relations; never write to them.
- Store data as saferp does: the same MongoDB collection names, field names and types. A different name or field is a
  porting issue even when the shape is otherwise the same.
- Record every difference from saferp, in stored data, endpoints or processes, in
  [Porting to saferp](docs/design/saferp-porting.md) in the same change, and tell the user in the report for the unit.
- When a change adds something saferp lacks (a dependency major, collection, process or auth rule), say so in the plan
  for the unit so the port cost is reviewed.

## Concurrent work

- Use separate worktrees and branches when multiple sessions work concurrently.
- Read every affected app's instructions; app instructions describe code and do not assign permanent session ownership.
- Coordinate overlapping changes before editing shared contracts or files. If another task owns a required change,
  put a request in the local work folder and use an explicit temporary stub rather than implementing a competing API.
- Change the root manifest, lockfile and CI workflows only when necessary. Resolve lockfile conflicts using the
  target branch's lockfile and pnpm, then inspect resolution changes; never hand-merge dependency graphs.
- Do not create additional agents or delegate work unless the user explicitly requests it.
