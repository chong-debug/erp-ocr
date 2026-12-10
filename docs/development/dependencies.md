# Dependency versions

The canonical version table is [dependency-versions.json](../../dependency-versions.json). It covers Node, pnpm and every
direct external npm dependency used by the template, including internal `@jig-software/*` packages. Each entry selects
only a major version; it does not prescribe a minor or patch. Workspace links are excluded. The stack and package
roles remain documented in [tech-stack.md](tech-stack.md).

## Initialization

The one-time initializer for a derived project:

- Queries each package's configured registry and selects its highest stable version within the supported major.
- Writes exact versions to consuming manifests and catalog entries; preserves peer ranges and the selected pnpm.
- Regenerates the lockfile using the developer's existing user-level npm configuration. It never reads or writes
  credentials directly.
- Runs strict-peer and frozen installs, formatters, repository checks, builds, and documented application/tooling
  tests, including isolated MongoDB suites. Docker is required; tests use distinct containers and ports.
- After all checks pass, prompts to discard old Git history and create an empty repository without a backup. It preserves remote definitions and current-branch
  push tracking. Since the remote retains template history, the initializer prints a `--force-with-lease` command for
  the first project commit, guarded by the previously observed upstream commit. The default is yes, including
  noninteractive runs; `--reinit-git` selects yes without prompting. Answer no to retain history.
  See [initialization instructions](../../README.md) for restrictions.
- Records the source commit and initialization time in a separate derivation record treated as immutable; the current
  alignment baseline is stored separately. See [template alignment](template-alignment.md).
- Leaves the template's extraction lockfile unchanged. The initializer can be removed after successful setup.

If no stable version exists, peer resolution fails, or a check fails, investigate the conflict. Do not widen a
supported major or discard peer ranges to force initialization through. The latest version within a major does not
prove compatibility.

Keep the pnpm major in this table consistent with the root `packageManager` declaration. pnpm stores its executable
dependencies in a separate lockfile YAML document; retain both documents. Build permissions belong in workspace
`allowBuilds`. Configure private registry tokens at user level ([setup](development.md#setup)).

## Periodic review

Review the table before each template release and at least quarterly; no automatic review is scheduled. Set
`reviewedOn` to the completed review date. The initial date records the source baseline, not a registry-wide version
review.

For each review:

- Consult official release notes, support/security information, and internal package peer requirements.
- Check Node, pnpm, TypeScript, build-tool, frontend, and internal server/database compatibility together.
- Validate proposed major changes by initializing a disposable project and running its full checks.
- Include migration instructions for any change. Do not add replacements solely because newer libraries exist.

For pre-1.0 packages, minor releases can break compatibility. Verify selected releases carefully and preserve any
required prerelease in the existing baseline until a compatible stable release or explicit exception is available.

Updating the template's supported majors affects future initialization. Existing projects keep their recorded
versions and lockfile until their own dependency update is requested. Keep the table's package list synchronized
when adding or removing a direct dependency.
