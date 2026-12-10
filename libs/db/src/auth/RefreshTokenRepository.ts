import { RefreshToken } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const RefreshTokenRepository = Repository.extend('RefreshTokenRepository', {
  schema: RefreshToken,
  autoTimestamps: { createTimestampKey: 'createdAt' },
  indexes: [
    { spec: { tokenHash: 1 }, options: { unique: true } },
    { spec: { sessionId: 1 } },
    { spec: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  ],
});
export type RefreshTokenRepository = Repository.infer<typeof RefreshTokenRepository>;
