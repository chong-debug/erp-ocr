import { z } from 'zod';

export const CountResponse = z.number().int().nonnegative();
export type CountResponse = z.infer<typeof CountResponse>;
