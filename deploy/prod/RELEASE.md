# Deploy a release bundle

- Run commands from the deployment folder. Stop and inspect any failed command.
- Use the adjacent [production README](README.md) for proxy routing and account maintenance.

## Prepare the host and download the bundle

- Provide Docker Engine, Compose, a shell, tar, gzip, curl and a TLS reverse proxy.
- Use a `linux/amd64` host with registry access and enough disk space for images and backups.
- Check existing stacks, networks and ports. Keep database and application ports private.
- Keep the bundled `PROJECT_NAME`. Change it only for multiple stacks of this project on one host.
- Give each additional stack separate names and data paths. Never reuse another stack's database.
- Replace the host, owner, username and tag in the commands below.
- Use the published bundle filename prefix if it differs from `erp-ocr-deploy`.
  The default is the root package name without its scope, plus `-deploy`.

1. Open the Gitea Release for the requested tag and download its `erp-ocr-deploy-<release-tag>.tar.gz` asset.
   For a scripted download, use the release asset URL:

   ```sh
   curl --fail --location --user '<username>' \
     --output 'erp-ocr-deploy-<release-tag>.tar.gz' \
     'https://gitea.jig.com.hk/<owner>/<repo>/releases/download/<release-tag>/erp-ocr-deploy-<release-tag>.tar.gz'
   ```

   - Curl prompts for a password or personal access token. Use a token with 2FA or OAuth.
   - The account needs access to the repository release. Docker login is separate.
   - `--user '<username>:<password-or-token>'` also works; prefer the prompt to avoid storing secrets in shell history.
   - Reference: [curl authentication](https://curl.se/docs/manpage.html#-u).

2. Confirm the release workflow succeeded, then list and extract the archive into an empty folder:

   ```sh
   tar -tzf 'erp-ocr-deploy-<release-tag>.tar.gz'
   mkdir -p '/srv/erp-ocr/incoming-<release-tag>'
   tar -xzf 'erp-ocr-deploy-<release-tag>.tar.gz' -C '/srv/erp-ocr/incoming-<release-tag>'
   ```

   - The archive has no enclosing directory. Keep the original archive for recovery.
   - It includes Compose, templates, docs and scripts. Images are pulled separately.

## Install a new deployment

1. Move the extracted folder to its permanent location, enter it and create `.env`:

   ```sh
   cp .env.example .env
   ```

   - Keep `PROJECT_NAME`; review `TZ` and the preset `RELEASE_VERSION`.
   - Set `IMAGE_PREFIX` if the registry/owner differs from the Compose default.
   - Put site changes in `compose.override.yml`; Compose loads it automatically.
   - If changing `PROJECT_NAME`, override application image names to match the published images.

2. Log in to the actual image registry, seed configuration and pull images:

   ```sh
   docker login gitea.jig.com.hk
   ./setup.sh
   docker compose config --quiet
   docker compose pull
   ```

   - Setup creates missing configs and a shared auth/core service key.
   - Review `volumes/{auth-server,core-server,migrator}/config.json` before startup.
   - Match server database names to migrator targets; match auth/core issuer, audience and service keys.

3. Configure [proxy routing](README.md) and start the stack:

   ```sh
   docker compose up -d
   ```

   - Attach the proxy to `${PROJECT_NAME}-prod` once the network exists; do not publish application ports.
   - The migrator baselines empty databases before servers and workers start.
   - Existing databases with pending migrations need the explicit [upgrade steps](#upgrade-an-existing-deployment).

4. Check [service health](#verify-the-deployment), [provision an administrator](README.md#account-provisioning-and-maintenance),
   then open the public web URL before admitting users.

## Upgrade an existing deployment

- Use `upgrade.sh` to stage a release; add `--apply` to back up and replace files.
- Keep the existing `PROJECT_NAME`, network, data paths and original release bundle.
- Never use `docker compose down -v` during an upgrade.
- From a source checkout, use `deploy/upgrade.sh --dir /path/to/deployment` with the same options.

Deployments whose bundled `upgrade.sh` predates Release asset downloads need a one-time manual bootstrap. Download and
extract the target release bundle as described above, then run its new helper from the extracted folder, pointing
`--dir` at the live deployment. This updates the live helper; later upgrades can use the standard procedure below.

```sh
./upgrade.sh --version '<release-tag>' --registry 'https://gitea.jig.com.hk' \
  --owner '<owner>' --repo '<repo>' --package 'erp-ocr-deploy' --user '<username>' \
  --dir '/srv/erp-ocr'
```

Add `--apply` only after reviewing the staged bundle and preparing maintenance as described below.

1. Read the release notes, plan maintenance and record current images with `docker compose ps -a`.
2. Stage the target release:

   ```sh
   ./upgrade.sh --version '<release-tag>' --registry 'https://gitea.jig.com.hk' \
     --owner '<owner>' --repo '<repo>' --package 'erp-ocr-deploy' --user '<username>'
   ```

   - Review `bundle/compose.yml`, `.env.example` and templates in the printed `upgrades/` directory.
   - Check compatibility with the live `compose.override.yml`.

3. Enable proxy maintenance. Stop and drain external writers, provisioning commands and project-specific workers.
   Stop the default application services; leave MongoDB running:

   ```sh
   docker compose stop auth-server core-server auth-worker core-worker web-client
   ```

   - Back up project-specific files and any configs or signing keys outside the default paths separately.

4. Apply the release and confirm the backup prompt:

   ```sh
   ./upgrade.sh --version '<release-tag>' --registry 'https://gitea.jig.com.hk' \
     --owner '<owner>' --repo '<repo>' --package 'erp-ocr-deploy' --user '<username>' --apply
   ```

   - The helper downloads again, checks the archive and validates Compose with the site override.
   - It requires only MongoDB to be running; it cannot detect external writers.
   - It runs the existing `backup.sh` before replacement. Backup failure or cancellation leaves live files unchanged.
   - It replaces bundle files and `RELEASE_VERSION`; it preserves other `.env` settings, overrides and `volumes/`.
   - It leaves removed bundle files for review. It does not run setup, pull images, migrate or start services.
   - Keep the printed recovery directory; see [backup and recovery files](#backup-and-recovery-files).

5. Apply reviewed config changes, validate and pull images:

   ```sh
   docker compose config --quiet
   docker compose pull
   ```

   - Run `./setup.sh` only to seed missing files. It preserves existing configs and keys; it does not merge new fields.

6. Inspect and apply migrations, reviewing each result before continuing:

   ```sh
   docker compose run --rm migrator status
   docker compose run --rm migrator run --dry-run
   docker compose run --rm migrator run
   ```

   - Keep writers stopped and run one migrator at a time.
   - Dry runs roll back changes. A failed migration rolls back its transaction; earlier migrations may remain applied.
   - Unknown migration records block startup. Resolve failures or [roll back](#roll-back-a-release).

7. Start and [verify](#verify-the-deployment) before removing maintenance:

   ```sh
   docker compose up -d
   ```

8. After success and the rollback window, delete this upgrade's work directories and temporary backups according to
   site retention policy. Preserve live data, configuration, unrelated backups and release bundles needed for recovery.

### Upgrade without the helper

1. Download and extract the target bundle into a separate folder.
2. Stop writers as above. Run `./backup.sh` and wait for success.
3. Save private copies of bundle files, `.env`, overrides, configs and signing keys outside the live folder.
4. Copy new bundle files into the deployment. Preserve `.env`, `compose.override.yml`, `volumes/` and `backups/`.
5. Set `RELEASE_VERSION` in `.env`, then follow the config, image, migration, startup and verification steps above.
6. Clean up upgrade backups after success and the rollback window.

- Alternatively, obtain `upgrade.sh` from a trusted release bundle and use `--dir /path/to/deployment`.

## Backup and recovery files

- `backup.sh` creates a timestamped directory containing:
  - `mongo.archive.gz`: the database archive.
  - `backup.txt`: backup time, stack path, images listed by Compose and recorded migrations.
- Manual backups default to `backups/<UTC-timestamp>/`.
- The helper uses `upgrades/<release-tag>.<YYYYMMDD-HHmmss>.<random>/`, with a UTC timestamp and four random hex characters.
- Each work directory contains:
  - `database-backups/<UTC-timestamp>/`: output from `backup.sh`.
  - `previous/`: replaced files, `.env`, override, default configs and auth signing keys.
  - `bundle/`: downloaded release files.
- Keep recovery files private; they include secrets. A `.partial` backup is incomplete.
- Back up project-specific persistent files separately; MongoDB archives exclude them.
- Copy failures and catchable interruptions trigger file restoration. After a forced kill or machine failure,
  keep maintenance enabled and recover manually from `previous/` and the old bundle.
- Avoid concurrent deployments or live edits during replacement.
- Remove a stale `.upgrade-lock` only after confirming no helper is running.

## Verify the deployment

1. Inspect services and logs:

   ```sh
   docker compose ps -a
   docker compose logs --tail=100 migrator mongo-replica-init
   docker compose logs --tail=100 auth-server core-server auth-worker core-worker web-client
   ```

   - Expect migrator and replica initialization to exit with code 0.
   - Expect MongoDB, auth-server, core-server and web-client to be healthy.
   - Expect workers to stay running without repeated errors; they have no healthchecks.

2. Check API readiness; both commands must succeed:

   ```sh
   docker compose exec -T auth-server wget -qO- http://127.0.0.1:3100/readyz
   docker compose exec -T core-server wget -qO- http://127.0.0.1:3100/readyz
   ```

3. Open the web client using its public URL and confirm it loads.
4. Confirm application image tags, background processing and release-specific checks.
5. Remove maintenance only after verification succeeds.

## Roll back a release

- There are no down migrations. Restore the pre-upgrade database if migrations changed it or compatibility is uncertain.
- Restoring discards database changes after the backup. Confirm that loss is acceptable.

1. Keep maintenance enabled. Stop and drain application services, workers, provisioning and external writers.
2. Restore the old bundle and saved `.env`, override, configs and signing keys in the same deployment folder.
   Preserve MongoDB data and backup archives; retain the original project name and paths.
3. Validate and pull the old images:

   ```sh
   docker compose config --quiet
   docker compose pull
   ```

4. Restore the matching pre-upgrade database when needed:

   ```sh
   ./restore.sh 'upgrades/<work-directory>/database-backups/<UTC-timestamp>'
   ```

   - For a manual backup, use `backups/<UTC-timestamp>` instead.
   - Check `backup.txt` against the selected release. Type `restore` when prompted.
   - The script validates the archive, replaces all non-system databases and leaves application services stopped.
   - Restore separately backed-up files as needed.
   - Skip database restore only if the old release supports the current data and migration records.

5. Check migrations and restart:

   ```sh
   docker compose run --rm migrator status
   docker compose up -d
   ```

6. Resolve pending or unknown migrations and repeat [verification](#verify-the-deployment) before reopening traffic.
