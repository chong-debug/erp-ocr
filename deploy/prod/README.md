# Production stack

- Runs versioned auth-server, core-server, web-client, and migrator images, plus their workers and MongoDB.
- MongoDB is a single-member replica set; database files are stored in `volumes/mongo/`.
- Auth-server, core-server, and web-client have no host port bindings.
- Attach the site's Nginx container to `${PROJECT_NAME}-prod` and route requests as shown below.
- Preserve the incoming `Host`, `X-Forwarded-For`, and `X-Forwarded-Proto` headers. The API config trusts one proxy.
- Adapt TLS and other proxy settings to the site's policy.

```nginx
location = /api/v1/auth/me {
  proxy_pass http://core-server:3100;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
location /api/v1/auth/ {
  proxy_pass http://auth-server:3100;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
location = /.well-known/jwks.json {
  proxy_pass http://auth-server:3100;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
location ^~ /api/v1/internal/ {
  return 404;
}
location /api/ {
  proxy_pass http://core-server:3100;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
location / {
  proxy_pass http://web-client:80;
  proxy_set_header Host $host;
}
```

## Deploy, upgrade and recover

Follow [Deploy a release bundle](RELEASE.md) to download and extract a release, prepare configuration, install or
upgrade the stack, verify it and roll back if needed. The guide ships beside this README in every release bundle and
includes migration, backup and restore steps.

From a source checkout, run `deploy/setup.sh prod` to prepare configuration under `deploy/prod/volumes/`.
Manual deployment folders also need the scripts from `deploy/` beside `compose.yml`, including `setup.sh`,
`seed-service-key.mjs`, `backup.sh`, `restore.sh`, `upgrade.sh`, `provision-user.sh` and `cleanup-orphan-accounts.sh`.

Only containers attached to `${PROJECT_NAME}-prod` can reach the app services. The site proxy terminates TLS.
The web container returns 404 for `/api/` so proxy routing errors are visible.

## Account provisioning and maintenance

- Ensure matching release images are available, MongoDB is ready, and auth-server is running. Core HTTP can remain
  stopped.
- Provision an administrator from the deployment folder:

  ```sh
  ./provision-user.sh --username admin --name Administrator --password-stdin < /secure/password
  ```

- Save the request UUID and retry interruptions with `--request-id UUID` and identical details.
- For an existing broker identity, use `--auth-subject SUBJECT --name Administrator` instead of local credentials.
- The wrapper runs a one-off core container with this stack's config and network; host Node.js is not needed.
- Preview unlinked accounts before deletion. During a maintenance window:

  ```sh
  ./cleanup-orphan-accounts.sh
  docker compose stop core-server
  # Stop/drain other core instances and provisioning CLI containers too.
  ./cleanup-orphan-accounts.sh --delete-account ACCOUNT_ID --operator OPERATOR --provisioning-stopped
  # Review the result before restarting provisioning.
  docker compose up -d core-server
  ```

- `--provisioning-stopped` is an operator acknowledgement, not a lock. Stop all core and provisioning callers and
  drain in-flight operations before deleting accounts.
- `--delete-account ID` can be repeated for reviewed IDs. The minimum age defaults to 24 hours;
  `--min-age-hours HOURS` overrides it.
- Unconfirmed results exit nonzero; inspect account and audit state before retrying.
- Both wrappers support `--help` and return the application CLI's exit status.
- From a source checkout, use `deploy/provision-user.sh prod` or `deploy/cleanup-orphan-accounts.sh prod` with the same
  CLI options. `--config FILE` names a container path, normally under `/app/volumes`.
