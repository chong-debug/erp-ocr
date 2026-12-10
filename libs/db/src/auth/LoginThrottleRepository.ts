import { LoginThrottle } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

export const LoginThrottleRepository = Repository.extend('LoginThrottleRepository', {
  schema: LoginThrottle,
  indexes: [{ spec: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }],
});
export type LoginThrottleRepository = Repository.infer<typeof LoginThrottleRepository>;
