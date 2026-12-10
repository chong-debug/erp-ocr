# Development

## Setup

Use pnpm and the Node major in the [dependency version table](../../dependency-versions.json). Node 25 and later do not
include Corepack, so install the version pinned by the root `packageManager` field directly with npm when setting up
the environment:

```sh
npm install --global pnpm@12.16.1
```

Supply the internal registry token through `JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN` in the environment.
Add this line once to your user-level `~/.npmrc`, preserving any existing settings. If this registry already has a
working auth entry, keep it rather than adding a duplicate:

```ini
//gitea.jig.com.hk/api/packages/jig-software/npm/:_authToken=${JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN}
```

Keep the placeholder literal in that file; pnpm reads the token from your environment. The committed project `.npmrc`
contains only the scoped registry URL. No auth-file override or JSON setting is needed.

In CI, create the same placeholder entry in the runner user's `~/.npmrc` and supply the token through the CI secret.
In Docker builds, create it in the build user's `~/.npmrc` and expose the deployment token only to install steps
through a BuildKit secret. Keep auth configuration out of runtime images and never use a token build argument.
See [pnpm authentication settings](https://pnpm.io/npmrc#moving-a-token-out-of-the-project-npmrc).

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --version
pnpm --filter @erp-ocr/web-client exec tsc --version
```

Both compiler commands must report the same version selected by the project's initialization.
The template's `packageManager` field and lockfile provide its tested extraction baseline. A derived project's
initializer materializes exact supported dependency versions and regenerates its lockfile.
No installation command starts services. Use the optional [development infrastructure](../../deploy/dev/README.md) when
MongoDB is needed for local development. The API and migrator have working builds and configuration; the web client
has a minimal typed health screen. See [core server development](../../apps/core-server/README.md) and the
[web client](../../apps/web-client/README.md).

## IDE setup

The repository includes project settings for Zed. They enable format-on-save with oxfmt, apply safe Oxc fixes to
JavaScript and TypeScript, use the Dockerfile language-server formatter, and configure the TypeScript and lint language
servers. These are editor conveniences; command-line checks remain the source of truth.

## Available checks

| Command                    | What it verifies                                                   |
| -------------------------- | ------------------------------------------------------------------ |
| `pnpm check`               | Formatting, ShellCheck, docs, migrations, lint and types           |
| `pnpm format:check`        | oxfmt over supported non-ignored files                             |
| `pnpm format:docker:check` | Dockerfiles with `dockerfile-utils`                                |
| `pnpm check:shell`         | Tracked shell scripts with ShellCheck                              |
| `pnpm check:docs`          | References throughout tracked text                                 |
| `pnpm lint`                | Type-aware oxlint, with warnings denied                            |
| `pnpm typecheck`           | Every package's compiler configuration                             |
| `pnpm build`               | Library declarations, auth/API/migrator executables and web bundle |
| `pnpm test:scripts`        | Repository tooling tests in disposable Git repositories            |
| `pnpm test:build`          | Cross-app production build metadata checks                         |
| `pnpm test:integration`    | Root cross-service suites, run by Node's built-in test runner      |

Web client: `pnpm --filter @erp-ocr/web-client typecheck` checks TypeScript and Lingui catalogs;
`pnpm --filter @erp-ocr/web-client test` runs its contract-client and locale-tool tests;
`pnpm --filter @erp-ocr/web-client build` creates the static production bundle.

`pnpm test:build` runs cross-app checks in `test/build/`, including verification that production SWC builds preserve
the decorator metadata required by dependency injection.

Root cross-service suites live in `test/integration/` as `*.test.mjs` files using Node's built-in `node:test` runner.
`pnpm test:integration` uses `test/integration/build.sh` to build auth-server, core-server, migrator and their workspace
dependencies, then shares one disposable MongoDB replica set across suites. The build skips the web bundle, which these
suites do not exercise. Each suite must use
unique database names, temporary config and key directories, and dynamically allocated loopback ports; run services
as child processes when they need separate application DI containers. Pass Node test-runner options through the
command to filter or diagnose suites.

Run the check, build and relevant application/tooling tests before review. Do not report library declaration builds as
runnable application builds or tooling tests as application coverage. Run `pnpm format` after editing through the
shell or when format checks fail.

## Documentation references

The checker scans Git-tracked working-tree content. Untracked files are checked once staged. Use
`pnpm check:docs --staged` to check the complete index as it would be committed, including partially staged
files. Both modes only read files. The shell entry point `scripts/check-docs.sh` works from any directory.

The policy and narrow exceptions are in [documentation standards](../documentation.md). Its tests cover references in documents, comments and
fixtures, allowed management instructions, partial staging, renamed/deleted files and binary content. Completeness
and freshness remain review responsibilities. The pre-commit hook checks staged shell lint, formatting and documentation
references, warns about changes to template derivation metadata, and checks changed migration sets; agent adapters format
changed files before staging and at session end.

Install ShellCheck with the system package manager (`brew install shellcheck` on macOS or
`sudo apt-get install shellcheck` on Debian). The pre-commit hook checks staged shell script content;
`pnpm check:shell` checks tracked scripts and runs in CI as part of `pnpm check`.

## Database and migrator tests

```sh
pnpm --filter @erp-ocr/core-server test:docker
pnpm --filter @erp-ocr/auth-server test:docker
pnpm --filter @erp-ocr/migrate test:docker
pnpm --filter @erp-ocr/db test:docker
pnpm --filter @erp-ocr/jobs test:docker
pnpm --filter @erp-ocr/migrator test
```

These commands start and remove their own MongoDB 7 single-member replica sets, with temporary in-memory data,
loopback-only ports and isolated containers. Defaults are `27127` for core-server, 27128 for auth-server,
`27137` for the migration runner, `27138` for database tests and `27139` for job tests. Override an occupied
port with `-- --port PORT`. These commands require Docker and pull the selected image tag with visible download progress; if pulling fails, they try the locally available image.

Each test file uses its own randomly named database and drops it after the suite. Test containers use no existing
stack or data directory. The database tests exercise generic emptiness detection, the startup guard and a test-only
Mongo ORM repository. They do not register a business collection in the template. The runner tests cover transactions,
rollback, dry runs, baselines, target selection and migration state.

API tests run from source through the shared SWC configuration. The test script remains `vitest run`.

The migrator tests check typed configuration and CLI usage/failure exits. Its CLI test suite prepares its executable
fixture; the package test script is also `vitest run`. It does not require a Mongo service. Tooling tests exercise generation, checking, removal before a first commit,
and refusal to remove tagged migrations in disposable Git repositories.

CI can provide its own isolated replica set, set `TEST_MONGO_URL`, and run package `test` commands instead of
`test:docker`. See [migration operations](../operations/migrations.md), [migration development](migrations.md) and
[the migrator README](../../apps/migrator/README.md).

## CI and releases

Gitea Actions runs on branch pushes. The test workflow installs the workspace using the runner user's `~/.npmrc` and
`JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN` secret, runs `pnpm check`, `pnpm test:scripts` and `pnpm test:build`, starts an
isolated MongoDB 7 single-member replica set, then runs all workspace package tests. Configure the `_CI_REGISTRY_ACCESS_TOKEN` secret for
private package installation and the release workflow. The release workflow also uses `_CI_REGISTRY` and
`_CI_REGISTRY_USER` repository variables for image publication and the release asset uploader's API login.

A pushed `vMAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCH-rc.N` tag triggers release. `scripts/release-image.sh` derives
the image prefix from `PROJECT_NAME` in the production `.env.example` and the Git remote, builds each `apps/*/Dockerfile`, checks the tag, clean
working tree and existing image tags, verifies image version/commit stamps, then pushes. `scripts/release-bundle.sh`
packages the production Compose folder and deploy scripts, verifies its images exist, then attaches the versioned bundle
to the matching Gitea Release. The release credential needs repository release-write access; local uploads also require
`jq`. Both scripts provide `--no-push`/`--no-upload` for build-only work and refuse unsafe releases unless `--force` is
passed. See their `--help` output before local use. Release publication is not part of routine checks. Existing
deployments with the old generic-package helper need the one-time bootstrap in the
[release deployment guide](../../deploy/prod/RELEASE.md#upgrade-an-existing-deployment).

## Dependencies and local services

Keep catalog consumers explicit and preserve peer compatibility ranges. Initialization resolves concrete versions
within the supported majors, then verifies the resulting workspace. Later dependency changes must include an
inspected lockfile and a successful frozen install. See [dependency policy](dependencies.md).

Before starting services, establish existing Compose projects and occupied ports according to root `AGENTS.md`.

| Service           | Default port |
| ----------------- | ------------ |
| Local API         | `3100`       |
| Local auth server | `3101`       |
| Vite              | `5180`       |
| Local MongoDB     | `27118`      |
| API test MongoDB  | `27127`      |
| Migration test DB | `27137`      |
| Database test DB  | `27138`      |
| Jobs test DB      | `27139`      |

These are defaults, not reservations. Bind host development services to loopback and recheck availability before use.
Run host apps with `scripts/dev.sh` and optional [development infrastructure](../../deploy/dev/README.md).
The [Docker preview](../../deploy/preview/README.md) publishes an nginx front door for packaged images.
Back up or restore the development database with `deploy/backup.sh dev` and `deploy/restore.sh dev BACKUP`. See the
[production stack](../../deploy/prod/README.md) for deployment to a site with its own reverse proxy.

Set `PROJECT_NAME` in each stack's `.env` file to the project slug. Compose adds distinct dev, preview and production suffixes
and creates service container names from those project names. Only stop or remove resources created for the current
task. Never use an unrelated project's data or service as a disposable test dependency.

Job infrastructure tests use a disposable replica set on port `27139` by default. Initialization accepts
`--jobs-test-port` independently of `--database-test-port`. They cover concurrent workers, crash
recovery and transactional enqueueing. See [job development](jobs.md) and [job operations](../operations/jobs.md).
