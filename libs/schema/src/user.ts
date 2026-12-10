import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { RoleAssignment } from './auth/authorization';

/** Core-server's application profile, linked to the broker by issuer and account ID subject. */
export const User = z.object({
  _id: objectId(),
  createdAt: z.date(),
  updatedAt: z.date(),
  authIssuer: z.string().min(1),
  authSubject: z.string().min(1),
  /** Broker account link; null for externally provisioned subjects without a local auth-server account. */
  authAccountId: objectId().nullable().optional(),
  name: z.string().min(1).max(200),
  status: z.enum(['active', 'deactivated']),
  /** Reject access JWTs issued before the most recent account deactivation, including after reactivation. */
  authTokensValidAfter: z.date().optional(),
  roleAssignments: z.array(RoleAssignment),
});
export type User = z.infer<typeof User>;
