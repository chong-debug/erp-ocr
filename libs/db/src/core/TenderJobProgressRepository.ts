import { JobProgress } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const TenderJobProgressRepository = Repository.extend('TenderJobProgressRepository', {
  schema: JobProgress,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { jobId: 1 }, options: { unique: true } }, { spec: { contractId: 1, createdAt: -1, _id: -1 } }],
});
export type TenderJobProgressRepository = Repository.infer<typeof TenderJobProgressRepository>;
