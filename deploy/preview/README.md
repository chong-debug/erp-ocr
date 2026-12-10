# Docker preview

- Preview runs packaged web, auth-server, core-server, worker, migrator, and MongoDB images.
- Nginx publishes one loopback origin at `http://127.0.0.1:8081`:
  - Broker auth and JWKS requests go to auth-server.
  - `/api/v1/auth/me` and other application API requests go to core-server.
  - Other requests go to the static web client.
- The auth/core service key and internal endpoints remain inside the Compose network.

## Build and start

From the repository root of an initialized checkout:

```sh
cp deploy/preview/.env.example deploy/preview/.env
deploy/setup.sh preview
deploy/preview/build.sh
(cd deploy/preview && docker compose up -d --wait)
```

- The build uses Compose image names and passes `JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN` as a BuildKit secret.
- Set `PREVIEW_TAG` in `.env` to choose the image tag for both build and startup.
- Set `WEB_PREVIEW_PORT` to a free host port.
- Compose keeps MongoDB data and app configs in the preview stack's ignored `volumes/` directory.
- The migrator applies pending migrations before servers start.
- Pass Docker Buildx options to `build.sh` after `--` when a different builder or build network is needed.

## Operate

- Check `/healthz` for web build information and `/readyz` for core readiness.
- Run Compose commands from `deploy/preview/` to inspect logs, check migration status, or stop the stack:

  ```sh
  docker compose run --rm migrator status
  docker compose down
  ```

- Use the [deployment helpers](../README.md) for account provisioning, cleanup, backup, and restore.
- To move data from another stack, back it up and restore it into preview after matching database names in the preview
  server and migrator configs.
