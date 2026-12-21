import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/**
 * saferp `FileType`. erp-ocr stores FS251 PDFs as `CertificateSignatureImage`, as saferp's FS251 upload and
 * `createCertificate` do, and tender PDFs, which saferp does not store, as `AttachmentFile`.
 */
export const FileType = z.enum([
  'ServiceReportReference',
  'CertificateSignatureImage',
  'MailAttachment',
  'EquipmentListOriginalCopy',
  'InvitationOriginalCopy',
  'RateBookOriginalCopy',
  'PurchaseOrderScannedCopy',
  'AttachmentFile',
  'ContractorLogo',
  'QuotationOtherDocument',
]);

export type FileType = z.infer<typeof FileType>;

/** saferp `UserFile`, field for field; the content is in the `userFile.bucket` GridFS bucket (`fid`). */
export const UserFile = z.object({
  _id: objectId(),
  fid: objectId().optional(),
  groupId: z.string().nullish(),
  type: FileType,
  filename: z.string(),
  /** The uploading user's ID as hex text, as saferp types it. */
  uploadedBy: z.string().nullish(),
  expiredAt: z.date().nullish(),
  // erp-ocr additions, optional so saferp's files still parse.
  contentType: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type UserFile = z.infer<typeof UserFile>;

/** A file erp-ocr uploaded, which always records its content type, size and hash. */
export const UploadedUserFile = UserFile.required({ contentType: true, size: true, sha256: true });

export type UploadedUserFile = z.infer<typeof UploadedUserFile>;
