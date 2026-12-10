# Developing database migrations

Database migration sets belong to `@erp-ocr/db`; `@erp-ocr/migrate` provides the generic runner. The
[operations guide](../operations/migrations.md) covers status checks and running migrations.

## Create or remove a migration

```sh
pnpm new:migration
pnpm check:migrations
pnpm remove:migration 1
```

The generator creates the next numbered, dated migration, a paired test, and the migration-set registration. Explain
its changes in the file header and complete the generated TODOs. With multiple sets, pass `--set path/to/migrations`;
`--name KEY` selects a new set's key, and `--test-db FILE` selects its database helper. A new set needs an explicit
database-emptiness implementation. The tools support `--help` and work from a repository subdirectory.

Removal is limited to the last migration and is refused if a Git tag contains its introducing commit. Once released,
never edit, rename, renumber or remove a migration. Add another migration instead; resolve duplicate sequence numbers
before merging branches.

## Migration contract

A migration default-exports `{ up } satisfies Migration`. Import runner types with `import type`; freeze any schemas or
helpers it needs, and do not import relative code or other workspace packages. Shared code changes over time and must
not alter the meaning of an old migration.

Pass the transaction session to every database operation. Parse old documents before changing them, leave
unrecognized shapes untouched with an operator-facing note, validate new shapes before writing, and update only
documents that need migration. Return `{ changed, notes }` with the number of changed documents and explanations.

Use `transaction: false` only when a migration cannot run in a transaction, such as some collection or index changes.
Explain why in a comment, honor `dryRun` yourself, and make the migration safe to resume after partial failure.

## Tests and checks

Use frozen raw fixtures against a real replica set. Cover the intended change, a second no-op run, a dry run with no
persistent changes, and unrecognized documents left intact. The database helper is
[`testDb.ts`](../../libs/db/test/testDb.ts). Do not add business fixtures to normal startup.

`pnpm check:migrations` checks filenames and dates, numbering, generated registration, self-contained imports,
default exports and paired tests. It does not verify transaction-session use or migration semantics; database tests
and review cover those.
