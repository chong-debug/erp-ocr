import { buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

export const HealthResponse = z.object({
  status: z.literal('UP'),
  timestamp: z.date(),
  version: z.string(),
  commit: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

export const ReadyResponse = z.object({
  status: z.enum(['ok', 'degraded']),
  mongo: z.enum(['up', 'down']),
});
export type ReadyResponse = z.infer<typeof ReadyResponse>;

/** Public, unauthenticated. */
export const systemContract = buildContract((c) =>
  c.endpoints({
    checkHealth: (e) =>
      e
        .method('GET')
        .summary('Liveness')
        .description('No I/O. Reports the running version.')
        .path('/healthz')
        .parse((p) => p.success.object(200, HealthResponse)),

    checkReady: (e) =>
      e
        .method('GET')
        .summary('Readiness')
        .description('Pings Mongo. 503 when a dependency is down.')
        .path('/readyz')
        .parse((p) => p.success.object(200, ReadyResponse).error.object(503, ReadyResponse)),
  }),
);
