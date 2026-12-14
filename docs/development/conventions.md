# Conventions

## Naming

| Scope                                                    | Convention                                                                                                           | Example                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Schema module filename                                   | Use camelCase.                                                                                                       | `runtimeSettings.ts`                    |
| Runtime and persisted schema variants                    | When both exist, use `X` for the runtime schema and `XDoc` for the persisted schema, including their inferred types. | `RuntimeSettings`, `RuntimeSettingsDoc` |
| Persisted schema without a runtime variant               | Use `X` without a `Doc` suffix, including its inferred type.                                                         | `User`                                  |
| Full API response schema                                 | Use `XRes` for entity `X`.                                                                                           | `UserRes`                               |
| List query schema                                        | Use `XListQuery` for entity `X`.                                                                                     | `UserListQuery`                         |
| Module-level constant                                    | Use uppercase letters with underscores between words.                                                                | `DEFAULT_USER_SORT`                     |
| Reduced list response schema                             | Use `XListRes` for entity `X`.                                                                                       | `UserListRes`                           |
| Creation schema and inferred type                        | Use `XInit` for entity `X`.                                                                                          | `UserInit`                              |
| Update schema and inferred type                          | Use `XPatch` for entity `X`.                                                                                         | `UserPatch`                             |
| Repository instance, property or argument                | Camel-case the type name; replace `Repository` with `Repo`.                                                          | `userRepo: UserRepository`              |
| Service instance, property or argument                   | Camel-case the type name; replace `Service` with `Serv`.                                                             | `tokenServ: TokenService`               |
| Project-defined identifier, including configuration keys | Use `URL`, not `Url`.                                                                                                | `baseURL`                               |
| Timestamp                                                | Use an `At` suffix when natural; omit it if the name already expresses a time boundary.                              | `createdAt`, `validAfter`               |

### OCR modules follow saferp

Service contracts, contractual locations, tender jobs and user files are ported from the saferp server and dashboard.
Their code uses saferp names instead of the table above, so both systems read alike:

- Schema files are named after the schema, such as `JobProgress.ts`. API result schemas use a `Result` suffix, such
  as `TenderJobProgressResult`.
- Contracts are `<name>Contract` in `<name>Contract.ts`, with saferp's endpoint names, paths and payloads.
- Services are `XProvider` or `XService`, injected under their full camel-case name, such as
  `tenderJobProgressService`.
- In the web client, each page lives in `src/app/<feature>/` (`contract`, `contractLocation`, `location`, `tenderUpload`,
  `fs251Upload`, `fs251Document`) with its table
  columns in `columns.tsx`. Server clients live in `src/lib/<server>/client.ts`, data hooks in
  `src/hooks/fetch/use-*.ts` and commands in `src/hooks/actions/use-*-actions.ts`; the hooks use TanStack Query.
  Shared page parts are in `src/components/`.

Other code keeps the conventions above.

## TypeScript and formatting

- Use strict TypeScript.
- Separate class methods, constructors and accessors with at least one blank line.

## Maintenance principles

- Proactively identify dead or obsolete code and recommend removing it. Do not keep code for hypothetical future use;
  verify whether it has callers or remains part of a supported interface before deleting it.

## Schemas and API contracts

- Give each type and shared shape one owner. Derive API responses from schemas; do not duplicate request or response types.
- Allow `libs/contract` to import `libs/schema`; do not reverse the dependency or re-export schema types from contracts.
- Keep schemas and contracts free of import-time side effects; mark their packages `sideEffects: false`.
- Chain schema operations inline unless an unexported intermediate schema has a useful, obvious name.
- Use trest contracts for server routes and client calls.
- Use ObjectId and Date schemas in contracts; let trest handle JSON conversion. Use `.toHexString()` explicitly for ObjectId strings.
- Exclude persistence-only fields, including `_authScopes`, from response schemas.
- Handle trest client failures through the returned `[error, result]`; do not call `.unwrap()` inside `try/catch`.

### List pagination

| Style       | Use when                                                                                                                         | Shared response helper                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Cursor list | Large or growing collections traversed sequentially, such as audit streams. Use a deterministic order with a unique tie-breaker. | [ListCursorRes](../../libs/contract/src/shared/listCursor.ts) |
| Page list   | Bounded collections where consumers need numbered pages, arbitrary page jumps and a total, such as user administration.          | [ListPageRes](../../libs/contract/src/shared/listPage.ts)     |

- Cursor lists expose a separate count endpoint using the shared [CountRes](../../libs/contract/src/shared/count.ts).
  Use `<collection>/-/count`, reserving `<collection>/:id` for individual records.
  Count all matches for the same search filters and authorization scopes, excluding cursor and limit; share filter
  construction between list and count.
- Fetch cursor counts only when needed. List requests must not compute totals automatically. Counts and pages
  are separate observations and can differ when data changes between requests.
- Page lists use offset/limit and include the matching total. Keep ordering deterministic; deep offsets can be
  costly, so use cursor traversal for growing datasets without a requirement for arbitrary page jumps.
- Keep the same search filters when following a cursor. A cursor marks a position, not a snapshot or an access grant.

## Database and persistence

- Let mongo-orm validate documents through repository `create` and `persist`; do not repeat schema parsing or validation in services.
- Check for existing records before inserting; use a covered query when possible. Do not use duplicate-key errors as existence checks.

## Runtime and configuration

- Use `@jig-software` DI, configuration, logging and lifecycle infrastructure.
- Log unexpected errors with the complete error object.
- Preserve lifecycle startup behavior: log and retry startup failures without rejecting `start()`.
- Keep configuration typed; provide examples and sensible defaults where possible.

## Tests and verification

- Cover every endpoint with end-to-end (E2E) tests.
- Test business-logic branches; avoid tests that only check request validation.
- Use Vitest for application and library tests. Prefer real HTTP/Mongo integration tests over mocks; unit-test pure functions.
- Put application and library tests in `test/` beside `src/`; keep frozen migration tests beside migration files.
- Put repository JavaScript tooling tests in `scripts/test/` as `*.test.js`, `*.test.mjs` or `*.test.cjs`; run them recursively with Node's runner through `pnpm test:scripts`.
- Use a real single-member replica set for transactions. Give each suite isolated databases; clean up only resources it owns.
- Use service names and test ports that do not collide with other projects or concurrent runs.
- Run relevant checks before review; allow no formatting differences, type errors or lint warnings. Report verification limitations; do not count missing runtime checks as passing tests.

## Scripts and Dockerfiles

- Put repository/developer tools in `scripts/`, agent-only tools in `scripts/agents/`, component tools in their component, and standalone deployment tools in `deploy/`.
- For repository Node.js CLI tools, use `.mjs`, import built-ins through `node:`, parse options with `node:util` `parseArgs`, and provide concise `--help` and invalid-option output.
- Write shell scripts for POSIX `sh` and use `set -eu`. Document purpose, requirements and options in a header; expose `--help` for command-line tools.
- Derive deployment names in release tools from package metadata, the Git remote and Compose configuration; do not hard-code a derived project's deployment identity.
- Keep credentials out of build arguments.
- Keep Dockerfiles self-contained; explain relevant reasons in inline comments rather than requiring root docs.
- Format Dockerfiles with `pnpm format:docker`; oxfmt does not format them.
- Use the pre-commit hook to check staged ShellCheck findings, formatting and documentation references, warn about
  changes to derivation metadata, and check migrations when their folders change.

## Documentation and review

- Follow [documentation standards](../documentation.md); record settled decisions alongside code in the same reviewable unit.
- Complete one unit and stop for review; commit and push only when asked.

## Commits and releases

- Use cz-emoji commit messages: `:emoji: (scope) Subject.` Use sentence case, a final full stop and at most 75 characters; keep one logical change per commit.
- Keep packages private at `0.0.0`.
- Use release tags `vMAJOR.MINOR.PATCH`, optionally suffixed with `-rc.N`, for the deployed system version. Create or publish tags only when explicitly asked.
- Keep Gitea branch CI running repository checks, tooling tests and package tests. A pushed `v*` tag builds and publishes all app images, then uploads the matching deployment bundle.
