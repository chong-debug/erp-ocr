import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** A broker login session owned by an account and associated with the provider used to authenticate it. */
export const AuthSession = z.object({
  _id: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
  accountId: objectId(),
  providerId: z.string().min(1),
  expiresAt: z.date(),
  revokedAt: z.date().nullable(),
});
export type AuthSession = z.infer<typeof AuthSession>;

/** Hashed opaque refresh credential; spent records support rotation and replay detection. */
export const RefreshToken = z.object({
  _id: objectId(),
  tokenHash: z.string(),
  sessionId: objectId(),
  expiresAt: z.date(),
  spentAt: z.date().nullable(),
  /** Explicit invalidation is distinct from rotation, so it is not evidence of token replay. */
  revokedAt: z.date().optional(),
  createdAt: z.date(),
});
export type RefreshToken = z.infer<typeof RefreshToken>;
