import { Attachment } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

/** saferp `AttachmentRepository`, with its indexes: codes are unique in a group. */
export const AttachmentRepository = Repository.extend('AttachmentRepository', {
  schema: Attachment,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [
    { spec: { groupId: 1 } },
    { spec: { type: 1 } },
    { spec: { 'links.location': 1 } },
    { spec: { 'links.serviceRequest': 1 } },
    { spec: { groupId: 1, code: 1 }, options: { unique: true } },
    { spec: { groupId: 1, 'links.location': 1, revision: 1 } },
    { spec: { groupId: 1, type: 1 } },
    { spec: { groupId: 1, contract: 1 } },
    { spec: { contract: 1, type: 1 } },
  ],
});
export type AttachmentRepository = Repository.infer<typeof AttachmentRepository>;
