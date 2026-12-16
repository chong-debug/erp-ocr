import type { z } from 'zod';

/** Names include a payload version so old queued work can retain its handler during deployments. */
export interface Task<T> {
  name: string;
  schema: z.ZodType<T>;
}

export interface TaskContext {
  /** Stable across retries of this job. Recurring jobs also need a business-period key for external effects. */
  jobId: string;
  signal: AbortSignal;
}

/** The abort reason when a job runs past its `timeoutMS`; a worker shutdown aborts with another reason. */
export class JobTimeoutError extends Error {
  constructor() {
    super('Job execution timeout.');
  }
}

export interface TaskOptions {
  concurrency?: number;
  timeoutMS?: number;
  /** Must exceed timeoutMS; expiration permits crash recovery, not exactly-once execution. */
  lockLifetimeMS?: number;
  maxAttempts?: number;
}
