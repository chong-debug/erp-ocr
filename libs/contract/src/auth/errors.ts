import { z } from 'zod';

import { GenericApiError, ReqValidationApiError } from '../shared/errors';

/** Stable conditions owned by auth-server. Generic HTTP failures do not use an application code. */
const AUTH_API_ERROR_CODES = [
  'auth.invalid_credentials',
  'auth.session_expired',
  'auth.local_account_exists',
  'auth.provisioning_request_conflict',
] as const;
export const AuthApiErrorCode = z.enum(AUTH_API_ERROR_CODES);
export type AuthApiErrorCode = z.infer<typeof AuthApiErrorCode>;

const AuthCodedApiError = z.discriminatedUnion('code', [
  z.strictObject({ message: z.string(), code: z.literal(AUTH_API_ERROR_CODES[0]) }),
  z.strictObject({ message: z.string(), code: z.literal(AUTH_API_ERROR_CODES[1]) }),
  z.strictObject({ message: z.string(), code: z.literal(AUTH_API_ERROR_CODES[2]) }),
  z.strictObject({ message: z.string(), code: z.literal(AUTH_API_ERROR_CODES[3]) }),
]);

export const AuthApiError = z.union([GenericApiError, ReqValidationApiError, AuthCodedApiError]);
export type AuthApiError = z.infer<typeof AuthApiError>;
