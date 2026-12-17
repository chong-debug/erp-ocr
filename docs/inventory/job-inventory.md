# Job inventory

This is the starting job inventory for this project and derived projects. Maintain it when adding, changing or
removing a registered job. The [jobs design](../development/jobs.md) describes
execution, ownership and recovery; linked task definitions own payloads and configuration validation.

| Task definition                                                            | Worker      | Responsibility                                                                                                       | Default trigger                                                   |
| -------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`audit.retention.v1`](../../apps/core-server/src/jobs/auditRetention.ts)  | Core worker | Remove expired business and authorization audit records from the core database                                       | Cron `0 0 * * *`                                                  |
| [`audit.retention.v1`](../../apps/auth-server/src/jobs/auditRetention.ts)  | Auth worker | Remove expired authentication and account audit records from the auth database                                       | Cron `0 0 * * *`                                                  |
| [`tender.extract.v1`](../../apps/core-server/src/jobs/tenderExtraction.ts) | Core worker | Read uploaded tender PDFs, with the table parser or paid models, and store the venues as draft contractual locations | Outbox, on upload, paid re-run, resume or approved model fallback |
| [`fs251.extract.v1`](../../apps/core-server/src/jobs/fs251Extraction.ts)   | Core worker | Read uploaded FS251 pages into records and match them against contractual locations                                  | Outbox, on upload or resume                                       |

## Audit retention

Both retention jobs are disabled by default. Set `auditRetention.days` in the owning service's configuration to enable
them; `auditRetention.schedule` overrides the trigger. Midnight uses the host timezone unless explicitly overridden;
the supplied Compose stacks default `TZ` to `Asia/Hong_Kong`. Each worker operates only on its own database.
Each run deletes records strictly older than its cutoff using `recordedAt`, preserving equality and newer records,
in batches of at most 1,000 by default. Disabling retention also disables a previously persisted schedule. Drain old
workers when changing policy so in-flight handlers cannot continue using old settings. See the [audit retention
policy](../design/audit.md#retention).

The shared [outbox dispatcher](../../libs/jobs/src/outbox.ts) forwards committed enqueue intent to Agenda. It is worker
infrastructure rather than a registered job; its notification mode follows `jobs.notificationMode`.

## Tender extraction

`tender.extract.v1` is queued when tender PDFs are submitted, a finished job is re-run with a paid action, or a failed
job is resumed or its model fallback approved. A run may take 60 minutes; past that it fails and waits to be resumed. The `tender:ai` command runs the same handler in its own process instead of queuing it. See
[tender location extraction](../design/tender-extraction.md) for its stages and failure handling.

## FS251 extraction

`fs251.extract.v1` is queued when FS251 files are submitted or a failed job is resumed. Vision jobs make paid OpenRouter
calls. A run may take 60 minutes; a longer run fails for a user to resume, with the pages already read kept,
instead of being retried. See [FS251 certificate extraction](../design/fs251-extraction.md) for its modes and spending limits.

## Maintaining the inventory

- Record each task's owning worker, purpose, trigger and definition. Include immediate and deferred tasks as they are added.
- Record opt-in settings and timezone requirements when applicable. Keep payload shapes and validation in their source definitions.
