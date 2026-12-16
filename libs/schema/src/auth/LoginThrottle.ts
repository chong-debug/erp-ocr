import { z } from 'zod';

/** Persisted failed-login count and temporary lockout expiry for a login throttle key. */
export const LoginThrottle = z.object({
  _id: z.string(),
  failures: z.number().int(),
  lockedUntil: z.date().nullable(),
  expiresAt: z.date(),
});
export type LoginThrottle = z.infer<typeof LoginThrottle>;
