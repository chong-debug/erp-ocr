# Authentication server

Auth-server owns accounts, credentials, provider identities, sessions and token signing. Core-server owns application
profiles and permissions. See the [auth overview](../../docs/design/auth.md) for principles, technologies and token support.
Local authentication is implemented; the [shared-auth interface](../../docs/design/shared-auth-interface.md) is proposed only.

## Configuration and use

The server and worker read `config.json` from `APP_VOLUMES_DIR`, which defaults to `./volumes` relative to
the app working directory. See [the example](config.example.json) and the
[host development guide](../../deploy/dev/README.md).

- Use the separate `erp-ocr-auth` database.
- Configure access-token and absolute session lifetimes with `accessTokenTtlSec` and `sessionAbsoluteTtlSec`.
- Persist signing keys across restarts and instances. Keep cookie Secure enabled in production.
- Configure a shared random `serviceKey` of at least 32 characters in both servers for account administration.
  Keep internal account routes outside public routing.
- Provision initial administrators through [core-server](../core-server/README.md#provisioning).

The [access control inventory](../../docs/inventory/access-control-inventory.md) lists routes and their access requirements.
[Deployment instructions](../../deploy/README.md) cover service setup and routing.

## Verification

Run `pnpm --filter @erp-ocr/auth-server test:docker` for the isolated MongoDB suite. Its default port is 27128;
change it with `-- --port PORT`. Run `pnpm --filter @erp-ocr/auth-server typecheck` for types.
See [development](../../docs/development/development.md) for shared checks and cross-service verification.

## Background workers

Each server image provides a separate worker entry point for its own database. Run and scale the Compose
`core-worker` and `auth-worker` services independently. See [job operations](../../docs/operations/jobs.md) for
configuration and recovery, and the [job inventory](../../docs/inventory/job-inventory.md) for retention policy.
