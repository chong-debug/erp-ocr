import { z } from 'zod';

/** saferp `SimpleResult`, returned by commands without a resource body. */
export const SimpleResult = z.object({
  success: z.boolean(),
});
export type SimpleResult = z.infer<typeof SimpleResult>;
