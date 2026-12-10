import { AuthAccount } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

const timestamps = { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' } as const;

export const AuthAccountRepository = Repository.extend('AuthAccountRepository', {
  schema: AuthAccount,
  autoTimestamps: timestamps,
  indexes: [
    { spec: { creationRequestId: 1 }, options: { unique: true, sparse: true } },
    { spec: { createdAt: -1, _id: -1 } },
    { spec: { status: 1, createdAt: -1, _id: -1 } },
  ],
});
export type AuthAccountRepository = Repository.infer<typeof AuthAccountRepository>;
