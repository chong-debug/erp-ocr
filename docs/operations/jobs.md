# Operating background workers

Each server has a worker for its own database. Workers have no HTTP listener, do not affect API readiness, and can be
run or scaled independently.

## Start and configure workers

For host development, build the apps and run:

```sh
pnpm --filter @erp-ocr/core-server worker
pnpm --filter @erp-ocr/auth-server worker
```

Each worker reads the owning app's configuration. Packaged deployments provide separate `core-worker` and
`auth-worker` services; see the [deployment guide](../../deploy/README.md#background-workers).

`jobs.notificationMode` defaults to `changeStream`, which requires MongoDB replica-set support. It watches Agenda and
outbox changes, including writes from separate API processes. Set it to `polling` to use periodic discovery;
`jobs.pollIntervalMS` applies only in that mode. Agenda retains its own recovery scans independently of this setting.
Configure worker concurrency and shutdown drain time for the service workload. When changing persisted schedule
configuration, follow the safe replacement steps in [job development guidance](../development/jobs.md#recurring-schedules).

## Inspect and retry work

From the owning app directory, with its configuration available:

```sh
node dist/worker.mjs --status
node dist/worker.mjs --retry-job JOB_ID
node dist/worker.mjs --retry-outbox OUTBOX_ID
```

Status reports job and outbox state without payloads. Stop and drain every owning worker before `--retry-job`; inspect
the effects first because a failed handler may have partially completed. This command schedules another attempt but
does not reset the handler's failure budget. `--retry-outbox` resets the dispatch budget and can run while workers are
active. Both commands refuse ineligible records.

Monitor overdue jobs, execution failures and exhausted outbox delivery. Status reports counts and a limited set of jobs;
logs include IDs and durations, not payloads.
Audit retention jobs are disabled unless configured; see the [job inventory](../inventory/job-inventory.md#audit-retention).
