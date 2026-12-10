import { z } from 'zod';

export const CountRes = z.number().int().nonnegative();
export type CountRes = z.infer<typeof CountRes>;
