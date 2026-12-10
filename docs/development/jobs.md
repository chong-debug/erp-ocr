# Scheduled and background jobs

The [job inventory](../inventory/job-inventory.md) lists registered tasks. This guide covers the job model and
implementation guarantees; the [operations guide](../operations/jobs.md) covers starting workers and recovery commands.

## Ownership and execution

`@erp-ocr/jobs` integrates Agenda with MongoDB. Each service owns its handlers, schedules and transactional outbox in
its own database. Agenda owns job state. HTTP processes can enqueue work, but only that service's worker executes it.
The shared library provides execution infrastructure; task definitions and handlers stay with their owning service.

Agenda jobs and outbox records act as deduplication receipts. Do not remove them while submission keys or outbox
records may be replayed. Reclaiming their storage needs a project-specific replay window and coordinated cleanup;
the template does not delete receipts automatically.

Workers forward committed outbox records to Agenda. A transaction that aborts leaves neither its business change nor
enqueue intent. Concurrent dispatch and lost acknowledgements are safe because an outbox record maps to one uniquely
indexed job. Independent enqueue requests still need business-level idempotency.

## Adding work

Define a shared `Task<T>` with a stable versioned name and Zod payload schema in the owning service. Producers and
workers import the same definition; register its handler through the worker configuration. Keep older handlers until
queued jobs using their payload version have drained. Payloads should contain identifiers and essential inputs, never
credentials, access tokens or unnecessary personal data.

- `client.enqueue(task, payload, { key?, runAt? })` persists independent work before returning its job ID. A stable key
  deduplicates submission retries for that task and preserves the original payload and due time.
- `client.enqueueInTransaction(task, payload, session, runAt?)` records intent with a business transaction. Obtain the
  client before opening the transaction and use the same Mongo client and session for both writes.

The outbox does not identify duplicate business requests. Use business-level idempotency when the caller can repeat an
independent operation.

## Recurring schedules

`worker.schedule` uses a stable ID and either `{ kind: 'interval', everyMS }` or
`{ kind: 'cron', expression, timezone }`. Cron uses Agenda's calendar and daylight-saving behavior; use UTC when
repeated or missing local clock times are undesirable. The default timezone follows the host, and the supplied Compose
stacks set `Asia/Hong_Kong`.

Registration preserves a schedule's due time across restarts and refuses implicit changes. Pass `undefined` to disable
a schedule. To change an expression, interval, timezone or payload, stop and drain all owning workers, remove that
schedule record, update configuration and restart. Use a new ID for an independent schedule.

Intervals are elapsed time from actual execution start, not wall-clock-aligned schedules or delays from completion.
Cron selects calendar occurrences. After downtime, an overdue job runs once and advances from its actual start; missed
periods are not replayed. If execution exceeds an interval, another run may become due immediately after completion.
Separate schedule IDs and independent jobs can run concurrently, including when they use the same handler.

## Delivery guarantees

Job delivery is at least once. Agenda's atomic claims prevent simultaneous ownership while a lock is valid. Expired
locks allow recovery after a crash, but do not fence a paused process that resumes after expiry. Protect external
effects with stable operation keys and database changes with atomic business guards.

Handlers receive an `AbortSignal` and should check it between batches and pass it to cancellable operations. Default
execution timeout is five minutes with a ten-minute lock; custom lock lifetime must exceed execution timeout. Locks do
not renew automatically. Cancellation is cooperative; split long work into bounded, resumable tasks. A handler that
ignores cancellation can overlap a recovered attempt.

Thrown failures retry with exponential backoff and jitter, up to five handler attempts by default. Exhausted one-time
jobs remain for inspection; recurring jobs continue at their next occurrence. Outbox dispatch has a separate budget of
ten failures before operator retry. Crashes are not counted as caught handler failures and can require operational
intervention. See the [operations guide](../operations/jobs.md) for shutdown, retry and monitoring guidance.

On SIGTERM or SIGINT, workers stop dispatching and drain handlers for the configured timeout, then signal cancellation
and exit. Set the orchestrator's termination grace longer than the drain time plus MongoDB timeouts.
