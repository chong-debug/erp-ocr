import { AuthSession } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

const timestamps = { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' } as const;

export const AuthSessionRepository = Repository.extend('AuthSessionRepository', {
  schema: AuthSession,
  autoTimestamps: timestamps,
  indexes: [
    { spec: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
    { spec: { accountId: 1 } },
    { spec: { providerId: 1, accountId: 1 } },
  ],
});
export type AuthSessionRepository = Repository.infer<typeof AuthSessionRepository>;
