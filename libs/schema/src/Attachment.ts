import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp `AttachmentType`: what an attachment is. erp-ocr stores certificates only. */
export const AttachmentType = z.enum(['certificate', 'reportCopy', 'field']);
export type AttachmentType = z.infer<typeof AttachmentType>;

/** saferp `AttachmentFileType`, from the uploaded file. */
export const AttachmentFileType = z.enum(['pdf', 'image', 'doc', 'xls', 'txt', 'other']);
export type AttachmentFileType = z.infer<typeof AttachmentFileType>;

/** saferp `AttachmentOverwriteSnapshot`: an earlier file and code of an attachment whose file was replaced. */
export const AttachmentOverwriteSnapshot = z.object({
  file: objectId().describe("UserFile's ID").nullish(),
  code: z.string(),
  remark: z.string().nullish(),
});
export type AttachmentOverwriteSnapshot = z.infer<typeof AttachmentOverwriteSnapshot>;

/** saferp `AttachmentLink`: a site the attachment belongs to, and the service request or report it came from. */
export const AttachmentLink = z.object({
  location: objectId(),
  serviceRequest: objectId().nullish(),
  serviceReport: objectId().nullish(),
});
export type AttachmentLink = z.infer<typeof AttachmentLink>;

/**
 * saferp `Attachment`, field for field: a file linked to sites. A certificate attachment has a `Certificate` holding
 * its dates and Parts 1–3. `revision` counts the attachments already linked to its sites; `code` is unique in a group.
 */
export const Attachment = z.object({
  _id: objectId(),
  type: AttachmentType,
  links: z.array(AttachmentLink),
  file: objectId().describe("UserFile's ID").nullish(),
  fileType: AttachmentFileType.nullish(),
  groupId: z.string(),
  contract: objectId(),
  code: z.string(),
  revision: z.number(),
  remark: z.string().nullish(),
  predecessor: z.boolean().optional(),
  overwrittenAttachments: z.array(AttachmentOverwriteSnapshot).optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Attachment = z.infer<typeof Attachment>;
