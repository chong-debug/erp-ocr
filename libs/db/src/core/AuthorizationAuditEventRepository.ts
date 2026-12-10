import { AuthorizationDeniedAuditEvent } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const AuthorizationAuditEventRepository = Repository.extend('AuthorizationAuditEventRepository', {
  schema: AuthorizationDeniedAuditEvent,
  indexes: [
    { spec: { recordedAt: -1, _id: -1 } },
    {
      spec: { 'visibility.kind': 1, 'visibility.resourceType': 1, 'visibility.resourceId': 1, recordedAt: -1, _id: -1 },
    },
  ],
});
export type AuthorizationAuditEventRepository = Repository.infer<typeof AuthorizationAuditEventRepository>;
