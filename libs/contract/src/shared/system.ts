import { buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

export const HealthRes = z.object({
  status: z.literal('UP'),
  timestamp: z.date(),
  version: z.string(),
  commit: z.string(),
});
export type HealthRes = z.infer<typeof HealthRes>;

export const ReadyRes = z.object({
  status: z.enum(['ok', 'degraded']),
  mongo: z.enum(['up', 'down']),
});
export type ReadyRes = z.infer<typeof ReadyRes>;

/** Public, unauthenticated. */
export const systemContr = buildContract((c) =>
  c.endpoints({
    checkHealth: (e) =>
      e
        .method('GET')
        .summary('Liveness')
        .description('No I/O. Reports the running version.')
        .path('/healthz')
        .parse((p) => p.success.object(200, HealthRes)),

    checkReady: (e) =>
      e
        .method('GET')
        .summary('Readiness')
        .description('Pings Mongo. 503 when a dependency is down.')
        .path('/readyz')
        .parse((p) => p.success.object(200, ReadyRes).error.object(503, ReadyRes)),
  }),
);
