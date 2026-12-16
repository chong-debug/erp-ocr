import { OpenRouterBudgetLock, OpenRouterCharge, OpenRouterResponse } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const OpenRouterChargeRepository = Repository.extend('OpenRouterChargeRepository', {
  schema: OpenRouterCharge,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { keyId: 1, status: 1 } }, { spec: { createdAt: -1, _id: -1 } }],
});
export type OpenRouterChargeRepository = Repository.infer<typeof OpenRouterChargeRepository>;

export const OpenRouterBudgetLockRepository = Repository.extend('OpenRouterBudgetLockRepository', {
  schema: OpenRouterBudgetLock,
  indexes: [],
});
export type OpenRouterBudgetLockRepository = Repository.infer<typeof OpenRouterBudgetLockRepository>;

export const OpenRouterResponseRepository = Repository.extend('OpenRouterResponseRepository', {
  schema: OpenRouterResponse,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [],
});
export type OpenRouterResponseRepository = Repository.infer<typeof OpenRouterResponseRepository>;
