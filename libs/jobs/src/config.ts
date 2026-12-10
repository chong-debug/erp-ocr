import { z } from 'zod';

export const Schedule = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('interval'), everyMS: z.number().int().min(1000) }),
  z.strictObject({
    kind: z.literal('cron'),
    expression: z
      .string()
      .trim()
      .refine((value) => [5, 6].includes(value.split(/\s+/).length), 'Use a five- or six-field cron expression.'),
    timezone: z
      .string()
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, 'Use a valid IANA timezone.')
      .default(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  }),
]);
export type Schedule = z.infer<typeof Schedule>;

export const JobsConfig = z.strictObject({
  notificationMode: z.enum(['changeStream', 'polling']).default('changeStream'),
  pollIntervalMS: z.number().int().min(100).default(1000),
  concurrency: z.number().int().positive().default(4),
  shutdownTimeoutMS: z.number().int().positive().default(25_000),
});
export type JobsConfig = z.infer<typeof JobsConfig>;
