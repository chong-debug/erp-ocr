# Job infrastructure

Agenda with MongoDB supplies durable schedules and background work for service-owned workers. The shared client
supports direct enqueueing and a transactional outbox; the worker integrates the existing lifecycle and logger.

See [job development](../../docs/development/jobs.md) for task authoring and schedule semantics, and
[job operations](../../docs/operations/jobs.md) for worker configuration, retries and infrastructure commands.
`pnpm --filter @erp-ocr/jobs test:docker` runs its
real replica-set tests on an isolated container (default port 27139; override with `-- --port PORT`).
