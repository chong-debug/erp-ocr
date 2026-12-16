import { TenderKeywordRecord } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

/** Changes to the built-in tender keyword list; one record per keyword and column. */
export const TenderKeywordRepository = Repository.extend('TenderKeywordRepository', {
  schema: TenderKeywordRecord,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { key: 1, column: 1 }, options: { unique: true } }],
});
export type TenderKeywordRepository = Repository.infer<typeof TenderKeywordRepository>;
