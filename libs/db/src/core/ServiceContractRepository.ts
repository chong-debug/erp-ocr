import { ServiceContract } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const ServiceContractRepository = Repository.extend('ServiceContractRepository', {
  schema: ServiceContract,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { jobNumber: 1 }, options: { unique: true } }, { spec: { createdAt: -1, _id: -1 } }],
});
export type ServiceContractRepository = Repository.infer<typeof ServiceContractRepository>;
