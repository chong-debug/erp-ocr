import { LocalCredential } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

const timestamps = { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' } as const;

export const LocalCredentialRepository = Repository.extend('LocalCredentialRepository', {
  schema: LocalCredential,
  autoTimestamps: timestamps,
  indexes: [{ spec: { username: 1 }, options: { unique: true } }, { spec: { accountId: 1 } }],
});
export type LocalCredentialRepository = Repository.infer<typeof LocalCredentialRepository>;
