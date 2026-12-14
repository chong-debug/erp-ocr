import { Fs251JobProgress } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const Fs251JobProgressRepository = Repository.extend('Fs251JobProgressRepository', {
  schema: Fs251JobProgress,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { jobId: 1 }, options: { unique: true } }, { spec: { contractId: 1, createdAt: -1, _id: -1 } }],
});
export type Fs251JobProgressRepository = Repository.infer<typeof Fs251JobProgressRepository>;
