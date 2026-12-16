# API server

Core-server owns application APIs, user profiles and scoped permissions. Auth-server owns credentials and sessions.
The API uses Koa, trest contracts and the shared DI, configuration, logging and lifecycle stack.
See the [auth overview](../../docs/design/auth.md) and [access control inventory](../../docs/inventory/access-control-inventory.md).

## Run locally

Use the host development workflow to set up MongoDB, apply migrations and run the server with reload.
For a separate terminal, use `scripts/dev.sh run core` or `scripts/dev.sh run core-worker`.
See the [host development guide](../../deploy/dev/README.md).

To run the server independently, copy [the example config](config.example.json) to `volumes/config.json` in
the app directory and edit the database and auth settings. Start the watcher with
`pnpm --filter @erp-ocr/core-server dev`. For a packaged host run, build with
`pnpm --filter @erp-ocr/core-server build`, then use `pnpm --filter @erp-ocr/core-server start`.

## Configuration and startup

The server and worker read `config.json` from `APP_VOLUMES_DIR`, which defaults to `./volumes` relative to
the app working directory. See [the example](config.example.json) for supported settings.
Supply the MongoDB URL and database name. Defaults bind to loopback on `3100` with API prefix `/api/v1`.

- Configure `authIssuer`, `authAudience` and `authJwksURL` to trust the intended auth-server.
- Set matching `serviceKey` values in both servers and set `authServiceURL` for account administration.
  Keep internal account routes outside public routing; see [deployment setup](../../deploy/README.md).
- Behind a proxy, configure `trustedProxyCount` to the actual proxy count. Use `host: "0.0.0.0"` in containers.
- `runtimeSettings` seeds initial settings only; persisted settings survive later configuration changes.
- Optional file logging uses the configured directory and retention. The example writes under `volumes/logs`.

Pending migrations prevent HTTP startup. Dependency failures are retried; SIGINT/SIGTERM drain requests before
shutdown. Lifecycle extensions must preserve MongoDB and pending HTTP listeners during failed-start recovery.

## FS251 and tender extraction

FS251 extraction runs in the worker; see [FS251 certificate extraction](../../docs/design/fs251-extraction.md).

- `fs251.ocrDataPath` holds the Tesseract language data, `eng.traineddata` and `chi_tra.traineddata`. It defaults to
  `tesseract` under `APP_VOLUMES_DIR`. Missing files are downloaded on first use; provide them on offline hosts.
- `fs251.maxFiles` and `fs251.maxFilePages` limit one job to 100 files of up to 80 pages by default.
- `fs251.alsURL` is the Hong Kong Address Lookup Service endpoint.
- `OPENROUTER_API_KEY` enables paid FS251 vision extraction and the paid tender actions. Set it in the environment or in a `.env` file beside
  `config.json`, copied from [the example](.env.example); `config.json` rejects a key. Variables already in the
  environment take precedence over the file.
- `openRouter.allowedFamilies`, `openRouter.maxOutputTokens` and `openRouter.reasoningEffort` limit the models offered
  and the cost of each call. `OPENROUTER_ALLOWED_FAMILIES` (comma-separated), `OPENROUTER_MAX_OUTPUT_TOKENS` and
  `OPENROUTER_REASONING_EFFORT` override them. Empty variables are ignored.
- Restart the server and worker after editing `.env`; the development watcher restarts on its own.

Paid tender extraction is described in [tender location extraction](../../docs/design/tender-extraction.md#paid-ai-extraction).
To run it from a shell, against a contract's job number, without the worker:

```sh
pnpm --filter @erp-ocr/core-server build
pnpm --filter @erp-ocr/core-server tender:ai --contract JOB_NUMBER --user-id USER_ID tender.pdf
```

It runs Full AI extraction (`ai`). `--discovery-model` and `--extraction-model` replace the models chosen on the website for this run. The command saves the result as a finished
job of the contract, then prints a JSON summary comparing it with the contract's current locations, which are never
sent to the model. It spends OpenRouter funds like the website does.

## Probes and HTTP behavior

| Route             | Behavior                                                           |
| ----------------- | ------------------------------------------------------------------ |
| `/healthz`        | Liveness without dependency I/O; version, commit and timestamp     |
| `/readyz`         | Mongo ping: 200 when available, 503 with degraded dependency state |
| `/api/v1/healthz` | Typed API equivalent of liveness                                   |
| `/api/v1/readyz`  | Typed API equivalent of readiness                                  |

The API prefix is configurable. Responses use ISO timestamps and build version/commit metadata.
Requests support `x-correlation-id`; generic failures use `{ message, code, details? }`.
See the [system contract](../../libs/contract/src/shared/system.ts) for probe response shapes.

## Tests

```sh
pnpm --filter @erp-ocr/core-server test:docker
```

This starts and removes an isolated MongoDB 7 replica set on `127.0.0.1:27127`, with a unique template container name
and temporary data. Override the port with `-- --port PORT`. Each test file uses an isolated database and ephemeral
HTTP port. No existing stack is used or stopped.

`pnpm test` is `vitest run`, matching the reference. When providing a replica set yourself, set `TEST_MONGO_URL` and
run that command in this app. Test-only routes and migration fixtures do not ship in the app. Production/development
and Vitest share `swc.config.cjs` for legacy decorator metadata.

Run root checks and builds as described in [Development](../../docs/development/development.md).

## Provisioning

Create an initial global administrator with auth-server running and matching service-key configuration:

```sh
pnpm --filter @erp-ocr/core-server build
pnpm --filter @erp-ocr/core-server provision:user --username admin --name "Administrator" --password-stdin < /secure/path/password
```

Core's HTTP server need not be running. Supply passwords through redirected stdin. Save the printed request UUID;
retry an interrupted operation with `--request-id UUID` and the same username, password and name.
Local provisioning also prints the shared audit operation ID; matching retries preserve it.
Provisioning never promotes an existing ordinary user or reactivates an inactive profile.

To provision an administrator for an existing broker identity without contacting auth-server:

```sh
pnpm --filter @erp-ocr/core-server provision:user --auth-subject SUBJECT --name "Administrator"
```

The subject must match the configured broker issuer's identity. This mode cannot be combined with local-account
options and does not provide an external login adapter.

For Docker deployments, use the [deployment wrappers](../../deploy/README.md#account-provisioning-and-cleanup)
to run provisioning and maintenance with the stack's image/config and no host Node.js.

## Administrator account creation

User administration requires global grants listed in the [access control inventory](../../docs/inventory/access-control-inventory.md).
New local users have an active profile with no role assignments. Use the CLI above for initial administrator setup.
For payloads and responses, see the [user contract](../../libs/contract/src/core/user.ts).

Account/profile creation spans separate databases. Retry interruptions with the original request UUID and details;
an incomplete operation can leave an auth account without application access. The response header `x-operation-id`
identifies a successful operation. Reuse the original request UUID and details to recover the account and finish
profile creation without duplicating committed audit events. A new request UUID cannot reuse an occupied username.
See [provisioning audit/recovery](../../docs/design/audit.md#consistency-and-recovery).

## Administrator user lifecycle

- Profile edits manage names; role-assignment replacement is a separate operation with a dedicated permission.
  Credentials are managed separately.
- Deactivation blocks application access and revokes sessions. Reactivation requires a fresh login.
- Deletion removes the profile and linked auth account, but does not remove related business resources.
- Deactivation and deletion reject self-targeting. At least one active global administrator must remain.
- Cross-service lifecycle operations are retryable rather than atomic; retry the same desired action after interruption.
  Retries use current state, with no `Idempotency-Key` header or replay cache.
- Profile/lifecycle changes have transactional audit records and return `x-operation-id` per attempt. See
  [audit consistency and recovery](../../docs/design/audit.md#consistency-and-recovery).

## Orphan account maintenance

Use the preview-first maintenance CLI to review unlinked auth accounts and delete explicitly selected abandoned
accounts with provisioning stopped. See [account maintenance](../../docs/operations/account-maintenance.md) for commands,
operator requirements and unconfirmed-result handling. No public cleanup endpoint is provided.

## Browser access

Bearer tokens support all protected methods; access cookies support GET and HEAD. See
[tokens and sessions](../../docs/design/auth.md#tokens-and-sessions) for transport, expiry and refresh behavior.

## Background workers

Each server image provides a separate worker entry point for its own database. Run and scale the Compose
`core-worker` and `auth-worker` services independently. See [job operations](../../docs/operations/jobs.md) for
configuration and recovery, and the [job inventory](../../docs/inventory/job-inventory.md) for retention policy.
