import { UserFile } from '@erp-ocr/schema';
import { FileRepository } from '@jig-software/mongo-orm';

/** Upload metadata with its content in the GridFS bucket of the same name. */
export const UserFileRepository = FileRepository.extend('UserFileRepository', {
  schema: UserFile,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  fileIdKey: 'fid',
  indexes: [],
});
export type UserFileRepository = FileRepository.infer<typeof UserFileRepository>;
