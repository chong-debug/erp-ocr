import { AuthAuditEvent } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const AuthAuditEventRepository = Repository.extend('AuthAuditEventRepository', {
  schema: AuthAuditEvent,
  indexes: [{ spec: { operationId: 1, recordedAt: -1, _id: -1 } }, { spec: { recordedAt: -1, _id: -1 } }],
});
export type AuthAuditEventRepository = Repository.infer<typeof AuthAuditEventRepository>;
