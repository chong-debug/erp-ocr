import { Location } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const LocationRepository = Repository.extend('LocationRepository', {
  schema: Location,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { contract: 1, contractualCode: 1 } }, { spec: { contract: 1, name: 1 } }],
});
export type LocationRepository = Repository.infer<typeof LocationRepository>;
