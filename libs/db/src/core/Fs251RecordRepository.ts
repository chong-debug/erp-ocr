import { Fs251Record } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const Fs251RecordRepository = Repository.extend('Fs251RecordRepository', {
  schema: Fs251Record,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { contract: 1, key: 1 }, options: { unique: true } }, { spec: { contract: 1, file: 1, page: 1 } }],
});
export type Fs251RecordRepository = Repository.infer<typeof Fs251RecordRepository>;
