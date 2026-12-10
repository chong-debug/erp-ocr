# Database skeleton

`@erp-ocr/db` groups repositories and migration sets by database: `src/auth` and `src/core`; repositories used by
both databases live in `src/shared`. Its package root re-exports all three; use `@erp-ocr/db/auth`,
`@erp-ocr/db/core` or `@erp-ocr/db/shared` when a consumer needs a specific database's repositories. Each repository
has its own file and is exported by its directory's `index.ts`.
`@erp-ocr/db/migrations` exports both database migration sets; each server imports its own set from that entry point.
The shared emptiness check ignores system collections and migration
bookkeeping. Document schemas declare their identifiers and timestamps inline. API connection and `MongoDI` wiring
belong to the API implementation.

See [migration operations](../../docs/operations/migrations.md) for set selection and execution behavior.

When extending a derived project, define its document schema in `@erp-ocr/schema`, then its repository under the
matching database directory using the existing ORM. For example, this documentation-only repository is not part of
the template's registered data:

```ts
import { Repository } from '@jig-software/mongo-orm';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

const Example = z.object({ _id: objectId(), createdAt: z.date(), updatedAt: z.date(), name: z.string() });
const ExampleRepository = Repository.extend('ExampleRepository', {
  schema: Example,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
});
type ExampleRepository = Repository.infer<typeof ExampleRepository>;
```

Register a concrete repository with `MongoDI.repository` in the API only when the derived project needs that
collection. Keep indexes with the repository and derive API shapes from shared schemas where they match.
Tests can register test-only repositories in their isolated database; no such fixture is imported during startup.

`pnpm --filter @erp-ocr/db test:docker` tests the empty set, baselines, pending/unknown records and a real ORM
round-trip against a disposable Mongo replica set. The default port is `27138`; use `-- --port PORT` if occupied.
