import { AuthIdentity } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

const timestamps = { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' } as const;

export const AuthIdentityRepository = Repository.extend('AuthIdentityRepository', {
  schema: AuthIdentity,
  autoTimestamps: timestamps,
  indexes: [{ spec: { provider: 1, subject: 1 }, options: { unique: true } }, { spec: { accountId: 1 } }],
});
export type AuthIdentityRepository = Repository.infer<typeof AuthIdentityRepository>;
