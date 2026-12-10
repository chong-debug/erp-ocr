import { AuditEvent } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const AuditEventRepository = Repository.extend('AuditEventRepository', {
  schema: AuditEvent,
  indexes: [
    { spec: { operationId: 1, recordedAt: -1, _id: -1 } },
    { spec: { recordedAt: -1, _id: -1 } },
    {
      spec: { 'visibility.kind': 1, 'visibility.resourceType': 1, 'visibility.resourceId': 1, recordedAt: -1, _id: -1 },
    },
  ],
});
export type AuditEventRepository = Repository.infer<typeof AuditEventRepository>;
