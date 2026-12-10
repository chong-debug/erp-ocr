# Orphan account maintenance

An unlinked auth account may be an interrupted creation or intentional pre-provisioning. Review candidates before
selecting IDs for deletion. Ordinary creation failures never trigger automatic account deletion.

## Preview

Core-server's CLI reads its own profiles and uses auth-server's service-key-protected account API. Configure the
intended core database, auth issuer, internal auth URL and matching service key. Pending migrations must be resolved.
The CLI does not start core's HTTP server or access the auth database directly.

```sh
pnpm --filter @erp-ocr/core-server build
pnpm --filter @erp-ocr/core-server cleanup:orphan-accounts
```

Preview is the default and does not delete accounts. The JSON report includes account IDs, usernames when present,
creation times and statuses. Both explicit account links and legacy issuer/subject links protect an account,
including inactive profiles. Preview scans are advisory rather than a snapshot of concurrent provisioning.

## Docker Compose deployments

Use `deploy/cleanup-orphan-accounts.sh local|prod` from a checkout, or `./cleanup-orphan-accounts.sh` from a release
bundle. These wrappers use the configured core image and mounted config without starting dependencies or core HTTP.
See [Docker account administration](../../deploy/README.md#account-provisioning-and-cleanup) for provisioning,
maintenance stop/restart commands and release-bundle usage. Deletion prerequisites below apply equally in Docker.

## Delete reviewed accounts

- Stop all core HTTP instances and other provisioning callers; drain in-flight work. Keep auth-server running.
- Confirm that each selected account is abandoned rather than intentionally pre-provisioned.
- Pass each reviewed account ID explicitly and identify the operator:

```sh
pnpm --filter @erp-ocr/core-server cleanup:orphan-accounts \
  --delete-account ACCOUNT_ID --operator OPERATOR --provisioning-stopped
```

Repeat `--delete-account ID` for additional accounts. There is no delete-all mode. `--min-age-hours HOURS` overrides
the default 24-hour minimum; it must be positive and finite. Use `--config FILE` for another core configuration,
relative to the app working directory. `--help` lists all options.

`--provisioning-stopped` acknowledges the maintenance condition; it does not enforce a distributed lock or stop
services. Link rechecks alone cannot close the race with a concurrent profile commit. Keep provisioning stopped
until deletion finishes. The CLI rechecks core links before deletion; auth rechecks the inspected creation time and
age cutoff. These checks protect against stale candidates while the operator controls cross-service concurrency.

| Status        | Meaning                                                               |
| ------------- | --------------------------------------------------------------------- |
| `candidate`   | Unlinked and old enough; still requires operator review.              |
| `linked`      | Protected by a core profile; skipped.                                 |
| `recent`      | Younger than the selected cutoff; skipped.                            |
| `missing`     | Account no longer exists; no deletion requested.                      |
| `deleted`     | Auth-server confirmed the deletion request.                           |
| `unconfirmed` | Inspection or deletion could not be confirmed; process exits nonzero. |

Unconfirmed deletion reports include an operation ID when a delete was attempted. Inspect the account and auth audit
history before repeating deletion; a response can be lost after commit. The CLI does not automatically retry deletes.

Auth-server removes credentials/identities and revokes sessions through the existing internal delete operation.
`auth.account_deleted` records the cleanup operator and reason in the same transaction; an audit-write failure rolls
back deletion. Audit history is retained. The optional trusted cleanup header is defined in the
[internal account contract](../../libs/contract/src/auth/internalAccount.ts); it does not expose a public cleanup endpoint.
