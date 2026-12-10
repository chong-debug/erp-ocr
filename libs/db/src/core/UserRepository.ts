import { User } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const UserRepository = Repository.extend('UserRepository', {
  schema: User,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [
    { spec: { authIssuer: 1, authSubject: 1 }, options: { unique: true } },
    { spec: { createdAt: -1, _id: -1 } },
    { spec: { status: 1, createdAt: -1, _id: -1 } },
  ],
});
export type UserRepository = Repository.infer<typeof UserRepository>;
