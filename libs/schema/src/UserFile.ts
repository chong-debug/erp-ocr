import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

export const FileType = z.enum(['TenderDocument', 'Fs251Document']);

export type FileType = z.infer<typeof FileType>;

/** saferp `UserFile` without groups; the content is in the `userFiles.bucket` GridFS bucket (`fid`). */
export const UserFile = z.object({
  _id: objectId(),
  fid: objectId().optional(),
  type: FileType,
  filename: z.string().min(1).max(255),
  contentType: z.string().min(1).max(120),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  uploadedBy: objectId().nullish(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type UserFile = z.infer<typeof UserFile>;
