import { TenderTableTemplate } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const TenderTableTemplateRepository = Repository.extend('TenderTableTemplateRepository', {
  schema: TenderTableTemplate,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [
    { spec: { templateId: 1, version: 1 }, options: { unique: true } },
    { spec: { contractId: 1, status: 1 } },
    { spec: { 'source.sourceKey': 1, 'source.page': 1, 'source.section': 1, contractId: 1 } },
  ],
});
export type TenderTableTemplateRepository = Repository.infer<typeof TenderTableTemplateRepository>;
