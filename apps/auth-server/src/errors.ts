import type { AuthApiError } from '@erp-ocr/contract/auth';
import { ServerHttpException } from '@jig-software/trest-koa-server';

const codedError = (status: number, content: AuthApiError) =>
  new ServerHttpException<Record<number, AuthApiError>>(status, content, { silent: true });

export const invalidCredentials = () =>
  codedError(401, { message: 'Invalid credentials.', code: 'auth.invalid_credentials' });

export const sessionExpired = () =>
  codedError(401, { message: 'Session expired. Sign in again.', code: 'auth.session_expired' });

export const localAccountExists = () =>
  codedError(409, { message: 'A local account with this username already exists.', code: 'auth.local_account_exists' });

export const provisioningRequestConflict = () =>
  codedError(409, {
    message: 'Request ID was already used with different credentials.',
    code: 'auth.provisioning_request_conflict',
  });
