# erp-ocr

Private pnpm workspace for a Koa API, React web client, MongoDB migrator and shared TypeScript libraries. Internal
`@jig-software/*` packages are expected.

## Project-specific setup

<!-- Add project-specific setup instructions here. -->

## Start your project

After initialization, use a project skill to discuss a migration or new product. Both workflows end with a plan for
review; implementation starts only after you ask the agent to proceed.

| Agent       | Discover                      | Draft specification             |
| ----------- | ----------------------------- | ------------------------------- |
| Codex       | `$discover-project`           | `$draft-project-spec`           |
| Claude Code | `/discover-project`           | `/draft-project-spec`           |
| OpenCode    | Ask to use `discover-project` | Ask to use `draft-project-spec` |

For example: “Use `discover-project` to plan migrating [repositories]” or “Help me shape [product idea].” See the
[discovery workflow](docs/development/project-discovery.md) and [skill setup](docs/development/agent-tooling.md#project-skills).

## Setup and checks

Use the Node and pnpm versions in [dependency-versions.json](dependency-versions.json). Configure the internal
registry token as described in [Development](docs/development/development.md#setup), then install:

```sh
pnpm install --frozen-lockfile
```

Run `pnpm check`, `pnpm build` and relevant tests before review. MongoDB integration tests require Docker; see
[Development](docs/development/development.md).

## Documentation

See the [documentation guide](docs/README.md) to find agent/developer guidance, system design, operations, inventories
and business requirements.

Optional source slices are available through the [recipe manager](docs/development/recipes.md). The catalog is removed
when initialization succeeds; agents should inspect the installed recipe index and fetch a recipe only when requested.
Commit before adding a recipe; use Git to undo the addition if it is no longer needed.
