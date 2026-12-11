import { DraftContractualLocation } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const DraftContractualLocationRepository = Repository.extend('DraftContractualLocationRepository', {
  schema: DraftContractualLocation,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { ocrJobId: 1 } }, { spec: { contractNumber: 1 } }],
});
export type DraftContractualLocationRepository = Repository.infer<typeof DraftContractualLocationRepository>;
