import { ContractualLocation } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const ContractualLocationRepository = Repository.extend('ContractualLocationRepository', {
  schema: ContractualLocation,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { contract: 1, contractualCode: 1 }, options: { unique: true } }],
});
export type ContractualLocationRepository = Repository.infer<typeof ContractualLocationRepository>;
