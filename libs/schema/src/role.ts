import { z } from 'zod';

/** Roles available for application users; assignments and enforcement belong to core-server. */
export const Role = z.enum(['admin', 'viewer']);
export type Role = z.infer<typeof Role>;
