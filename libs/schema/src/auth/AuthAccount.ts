import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** Broker-owned principal whose ID is the stable subject in access tokens and links to sessions. */
export const AuthAccount = z.object({
  _id: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
  status: z.enum(['active', 'deactivated']),
  /** Correlates retries of service-created accounts; CLI accounts omit it. */
  creationRequestId: z.uuid().optional(),
  /** Links creation audit records without a separate recovery workflow. */
  creationOperationId: z.uuid().optional(),
});
export type AuthAccount = z.infer<typeof AuthAccount>;

/** Maps one provider's stable subject to a broker account; one account may have several identities. */
export const AuthIdentity = z.object({
  _id: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
  provider: z.string().min(1),
  subject: z.string().min(1),
  accountId: objectId(),
});
export type AuthIdentity = z.infer<typeof AuthIdentity>;

/** Local password login material, kept separate from the provider identity mapping. */
export const LocalCredential = z.object({
  _id: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
  accountId: objectId(),
  username: z.string().min(1).max(100),
  passwordHash: z.string(),
});
export type LocalCredential = z.infer<typeof LocalCredential>;
