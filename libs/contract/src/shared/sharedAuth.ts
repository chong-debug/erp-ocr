import { z } from 'zod';

/** Proposed server-to-server credential broker contract; not an OAuth password-grant implementation. */
export const SharedLoginBody = z.strictObject({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(64),
});
export type SharedLoginBody = z.infer<typeof SharedLoginBody>;
export const SharedRefreshBody = z.strictObject({ refreshToken: z.string().min(1) });
export type SharedRefreshBody = z.infer<typeof SharedRefreshBody>;
export const SharedRevokeBody = SharedRefreshBody;
export const SharedSessionResponse = z.strictObject({
  subject: z.string().min(1),
  grantId: z.string().min(1),
  refreshToken: z.string().min(1),
  refreshExpiresAt: z.date(),
  sessionExpiresAt: z.date(),
});
export type SharedSessionResponse = z.infer<typeof SharedSessionResponse>;
