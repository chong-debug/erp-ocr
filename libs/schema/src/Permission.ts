import { z } from 'zod';

/** Operations that application authorization can grant. */
export const Permission = z.enum([
  'audit:read',
  'documents:read',
  'documents:write',
  'settings:read',
  'settings:update',
  'users:create',
  'users:read',
  'users:update-profile',
  'users:update-role-assignment',
  'users:update-status',
  'users:delete',
]);
export type Permission = z.infer<typeof Permission>;
