import { StoredRuntimeSettings } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const RuntimeSettingsRepository = Repository.extend('RuntimeSettingsRepository', {
  schema: StoredRuntimeSettings,
  indexes: [],
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
});
export type RuntimeSettingsRepository = Repository.infer<typeof RuntimeSettingsRepository>;
