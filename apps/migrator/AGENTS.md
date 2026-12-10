# Migrator instructions

Read root `AGENTS.md` and its linked architecture, stack, conventions and development documentation.

- Keep generic migration behavior in `@erp-ocr/migrate`; this app owns typed configuration and the selected sets.
  Database migration sets belong in `@erp-ocr/db` and are shared with the API startup guard.
- Preserve transactional records, dry runs, status/start/run commands, target selection and non-zero failure exits.
  Production automatic migration defaults off.
- Ship an empty application migration set. Test fixtures may use disposable data; do not copy source-project data,
  collections or migrations into the template.
- Follow root checks and run applicable configuration tests, migration infrastructure tests and the CLI build.
