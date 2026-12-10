import { z } from 'zod';

import { AuditEnvelope, AuditOutcome } from './audit';
import { Scope } from './auth/authorization';
import { Permission } from './permission';

export const AuthorizationDeniedAuditEvent = AuditEnvelope.extend({
  service: z.literal('core-server'),
  action: z.literal('authorization.denied'),
  outcome: z.literal(AuditOutcome.enum.denied),
  data: z.strictObject({
    // Preserve historical denial records after permission renames; enforcement accepts only current Permission values.
    permission: z.union([Permission, z.enum(['users:update', 'users:status'])]),
    requestedScopes: z.array(Scope).min(1),
  }),
});
export type AuthorizationDeniedAuditEvent = z.infer<typeof AuthorizationDeniedAuditEvent>;
