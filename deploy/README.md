# Deployment stacks

| Stack                        | Purpose                                                      |
| ---------------------------- | ------------------------------------------------------------ |
| [dev](dev/README.md)         | Optional MongoDB replica set for host development.           |
| [preview](preview/README.md) | Packaged application images behind one local nginx origin.   |
| [prod](prod/README.md)       | Versioned application images for a site-level reverse proxy. |

For release bundle download, installation, upgrades, verification and rollback, follow
[Deploy a release bundle](prod/RELEASE.md). This guide is also included in the bundle.

## Stack behavior

- Each stack has its own Compose project and persistent data directory.
- Development uses host apps and explicit migrations.
- Preview applies pending migrations automatically before servers and workers start.
- Production requires migrations to be inspected and applied explicitly before an upgrade.
- Start with the stack-specific README:
  - `scripts/dev.sh setup` for development.
  - `deploy/setup.sh preview` or `deploy/setup.sh prod` for packaged stacks.

## Initialize deployment files

- `deploy/setup.sh preview` and `deploy/setup.sh prod` seed packaged stack configuration and volume permissions.
- `scripts/dev.sh setup` prepares host-development configuration.
- Setup preserves existing operator files and asks before changing ownership in an existing `volumes/` directory.
- Packaged setup creates missing config files, MongoDB and API log directories, and one shared random service key for
  auth-server and core-server. The key stays in config files and is not printed.
- Setup prompts for unresolved template placeholders when creating files; values apply only to newly created files.
- Reruns preserve valid matching keys, copy a key to the other service when only one is configured, and reject invalid
  or conflicting keys.
- Setup does not provision accounts or run database migrations.
- Release bundles include `seed-service-key.mjs` beside `setup.sh`; keep the helper with the script when copying tools.

## Account provisioning and cleanup

- Requirements:
  - Prepare the stack configs and build or pull matching images.
  - Ensure MongoDB is running and migrations are applied.
  - Run local provisioning and cleanup only while auth-server is running.
  - Docker Compose is required; host Node.js and pnpm are not.
- The wrappers run a one-off core-server container with the selected stack's config and network. They do not build or
  pull images, publish ports, or start dependencies. Core HTTP may remain stopped.
- From a source checkout, select a stack or explicit stack folder:

  ```sh
  deploy/provision-user.sh preview --username admin --name Administrator --password-stdin < /secure/password
  deploy/provision-user.sh prod --auth-subject SUBJECT --name Administrator
  deploy/cleanup-orphan-accounts.sh prod
  ```

- Use `--request-id UUID` and identical details to retry interrupted local provisioning; save the UUID printed by the
  CLI. Passwords are read from stdin, not command arguments.
- `--config FILE` is a path inside the container, normally under `/app/volumes`. Use `--help` for application options.
- Cleanup defaults to reporting unlinked accounts. Review each candidate before deleting it; some may be intentionally
  pre-provisioned.
- Before deletion, stop all core instances and provisioning callers, drain in-flight operations, and keep auth-server and
  MongoDB running. `--provisioning-stopped` acknowledges this condition; it does not stop services or provide a lock.
- Repeat `--delete-account ID` for each reviewed account. `--min-age-hours HOURS` changes the 24-hour default.
- See [account maintenance](../docs/operations/account-maintenance.md) for link protection, audit behavior, and result statuses.
- Release bundles include both wrappers beside `compose.yml`; omit the stack selector:

  ```sh
  ./provision-user.sh --username admin --name Administrator --password-stdin < /secure/password
  ./cleanup-orphan-accounts.sh
  ```

## Database backups and restores

- `backup.sh` writes a private, timestamped MongoDB archive and a text record of the running images and recorded
  migrations. It uses `mongodump --oplog` for a consistent archive while the replica set is running.
- By default, backups go under the stack's `backups/` directory. Use `--out DIR` for another disk.
- The script estimates required space and asks for confirmation. Use `--yes` for unattended operation; it refuses when
  available space is below the estimate.

  ```sh
  deploy/backup.sh dev
  deploy/backup.sh preview
  deploy/backup.sh prod
  deploy/backup.sh prod --out /path/to/backup-disk --yes
  ```

- `restore.sh` validates the archive, stops stack writers, replaces every non-system database, and leaves other
  services stopped. It requires typing `restore` unless `--yes` is passed.
- Restore discards database changes made after the backup. Check `backup.txt` and image configuration before restarting.

  ```sh
  deploy/restore.sh dev deploy/dev/backups/<timestamp>
  deploy/restore.sh prod backups/2026-10-30T081500Z
  ```

- MongoDB archives do not include persistent files added by a derived project; back those up separately.

## Background workers

- Each server image has a separate worker entry point for its own database.
- Run and scale the Compose `core-worker` and `auth-worker` services independently.
- See [job operations](../docs/operations/jobs.md) for worker configuration and recovery, and the
  [job inventory](../docs/inventory/job-inventory.md) for registered work and retention policy.
