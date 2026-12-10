import { z } from 'zod';

/** Proposed server-to-server credential broker contract; not an OAuth password-grant implementation. */
export const SharedLoginReq = z.strictObject({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(64),
});
export type SharedLoginReq = z.infer<typeof SharedLoginReq>;
export const SharedRefreshReq = z.strictObject({ refreshToken: z.string().min(1) });
export type SharedRefreshReq = z.infer<typeof SharedRefreshReq>;
export const SharedRevokeReq = SharedRefreshReq;
export const SharedSessionRes = z.strictObject({
  subject: z.string().min(1),
  grantId: z.string().min(1),
  refreshToken: z.string().min(1),
  refreshExpiresAt: z.date(),
  sessionExpiresAt: z.date(),
});
export type SharedSessionRes = z.infer<typeof SharedSessionRes>;
