# Migrator

Runs configured MongoDB migration targets with `@erp-ocr/migrate`. Each target selects a bundled migration set;
the initial sets are `core` and `auth`, both exported by `@erp-ocr/db/migrations` and containing no application
migrations.

From the repository root, prepare the host configuration once:

```sh
mkdir -p apps/migrator/volumes
cp apps/migrator/config.example.json apps/migrator/volumes/config.json
```

Edit its database URL and name before use. The example points at the template's local Mongo port `27118`, not another
project's database. The migrator needs a replica set for transactions. See the [development infrastructure](../../deploy/dev/README.md).
Local config and data remain git-ignored.

```sh
pnpm --filter @erp-ocr/migrator migrate status
pnpm --filter @erp-ocr/migrator migrate start
pnpm --filter @erp-ocr/migrator migrate run --dry-run
pnpm --filter @erp-ocr/migrator migrate run
```

`migrate` builds the executable, then runs it from the app directory. Alternatively, build once with `pnpm build`
here and run `node dist/index.mjs COMMAND`. The executable reads `config.json` from `APP_VOLUMES_DIR`, which
defaults to `./volumes` relative to the process working directory. The host launcher sets this variable for
`scripts/dev.sh run migrate`. Add `--target NAME` to select one configured target.

Configuration is validated with Zod. `targets` is a non-empty array with unique target names; each has `name`,
`databaseURL`, `databaseName` and `migrations` (a known set name). Global `autoMigrate` defaults to false; a target
may override it. Unknown keys or migration sets are refused. Never commit credentials in example configuration.

`status` reports migration state. `start` runs pending changes only when allowed by `autoMigrate`, or baselines an
empty database. `run` executes pending changes regardless of `autoMigrate`; `--dry-run` rolls back transactional
changes. Targets are attempted in order, including after a failure. Exit codes are 0 for success, 1 for a failed or
refused target/config, and 2 for bad command usage. Unknown migration records block execution and startup.
See [migration operations](../../docs/operations/migrations.md) for status checks and execution, and
[migration development](../../docs/development/migrations.md) for writing and testing migrations.

`pnpm --filter @erp-ocr/migrator test` runs `vitest run`. The CLI suite prepares its executable fixture and checks
the compiled entry point, including
usage and dependency-failure exits. Generic runner tests live in `libs/migrate`; real database skeleton tests live
in `libs/db`. All application migration lists remain empty after running these tests.
