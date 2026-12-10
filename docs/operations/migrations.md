# Running database migrations

The [migrator](../../apps/migrator/README.md) selects migration sets owned by `@erp-ocr/db`. Each API checks its
database's set before serving requests. The template sets contain no business migrations.

## Check and apply changes

From the repository root, use the migrator configuration for the intended databases:

```sh
pnpm --filter @erp-ocr/migrator migrate status
pnpm --filter @erp-ocr/migrator migrate start
pnpm --filter @erp-ocr/migrator migrate run --dry-run
pnpm --filter @erp-ocr/migrator migrate run
```

`status` reports recorded, pending and unknown migrations. `start` baselines an empty database; with existing data it
runs pending migrations only when `autoMigrate` is enabled. `run` applies pending changes regardless of that setting;
`--dry-run` executes transactional changes and rolls them back. Use `--target NAME` to select a configured target.
See the migrator README for configuration and complete command behavior.

Before production data changes, take a database backup. Inspect status and dry-run output, then apply migrations
explicitly; production automatic migration defaults off. See the [production deployment guide](../../deploy/prod/RELEASE.md#upgrade-an-existing-deployment).

## Safety and recovery

- Run only one migrator against a target at a time.
- A migration and its record commit together. A failed transaction rolls back; previously committed migrations remain applied.
- Unknown migration records block startup and execution because they may belong to a newer release.
- There are no down migrations. Restore a pre-migration backup to roll back data changes.
- The migrator tries configured targets in order, including after one target fails; a failed or refused target returns a nonzero exit.

For how to create, test or change a migration, see [developing database migrations](../development/migrations.md).
