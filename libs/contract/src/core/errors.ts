import { z } from 'zod';

import { GenericApiError, ReqValidationApiError } from '../shared/errors';

/** Stable conditions owned by core-server. Generic HTTP failures do not use an application code. */
const CORE_API_ERROR_CODES = [
  'core.username_already_exists',
  'core.provisioning_request_conflict',
  'core.profile_already_linked',
  'core.last_active_global_administrator',
  'core.self_user_removal',
] as const;
export const CoreApiErrorCode = z.enum(CORE_API_ERROR_CODES);
export type CoreApiErrorCode = z.infer<typeof CoreApiErrorCode>;

const CoreCodedApiError = z.discriminatedUnion('code', [
  z.strictObject({ message: z.string(), code: z.literal(CORE_API_ERROR_CODES[0]) }),
  z.strictObject({ message: z.string(), code: z.literal(CORE_API_ERROR_CODES[1]) }),
  z.strictObject({ message: z.string(), code: z.literal(CORE_API_ERROR_CODES[2]) }),
  z.strictObject({ message: z.string(), code: z.literal(CORE_API_ERROR_CODES[3]) }),
  z.strictObject({ message: z.string(), code: z.literal(CORE_API_ERROR_CODES[4]) }),
]);

export const CoreApiError = z.union([GenericApiError, ReqValidationApiError, CoreCodedApiError]);
export type CoreApiError = z.infer<typeof CoreApiError>;
