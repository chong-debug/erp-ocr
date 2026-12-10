import { STATUS_CODES } from 'http';

import { ApiError, ApiErrorDetails, ReqValidationApiErrorDetail } from '@erp-ocr/contract/shared';
import { PreparerValidationError } from '@jig-software/trest-core';
import {
  isServerHttpException,
  isServerPrepareException,
  ServerHttpException,
  ServerPrepareException,
} from '@jig-software/trest-koa-server';

/**
 * Every failure leaves the server as `{message, code?, details?}`. Handlers throw these helpers; anything else that
 * escapes is normalised by `toApiError`.
 *
 * `silent`: these are expected outcomes, not faults, so trest-koa-server must not log them as errors.
 */
const apiException = (status: number, message: string, details?: ApiErrorDetails) =>
  new ServerHttpException<Record<number, ApiError>>(
    status,
    { message, ...(details ? { details } : {}) },
    { silent: true },
  );

export const unauthenticated = (message = 'Authentication required.') => apiException(401, message);
export const forbidden = (message = 'Permission denied.') => apiException(403, message);

export const badRequest = (message: string, details?: ApiErrorDetails) => apiException(400, message, details);
/** A rule the schema cannot express (e.g. a configured minimum), reported like a schema failure. */
export const validationFailed = (path: string, message: string) =>
  apiException(400, `${path}: ${message}`, { fields: [{ path, message }] });
export const notFound = (resource: string, id: string) => apiException(404, `${resource} "${id}" was not found.`);
export const conflict = (message: string) => apiException(409, message);
export const payloadTooLarge = (message: string) => apiException(413, message);
export const badGateway = (message: string) => apiException(502, message);
export const tooManyRequests = (message = 'Too many attempts. Try again later.') => apiException(429, message);

/**
 * Validation issues from a failed prepare. trest wraps them in a `PreparerValidationError` whose issue paths start
 * with the handler argument index (e.g. `[0, 'name']` for the body); drop it so `path` names the field.
 */
function prepareDetails(err: ServerPrepareException): ApiErrorDetails | undefined {
  if (!(err.error instanceof PreparerValidationError)) return undefined;
  return {
    fields: err.error.issues.map(({ path, message }) => ({
      path: (typeof path[0] === 'number' ? path.slice(1) : path).map(String).join('.'),
      message,
    })),
  };
}

export interface NormalisedError {
  status: number;
  body: ApiError;
  /** True for faults worth an error log (5xx). */
  unexpected: boolean;
}

/**
 * Normalises an error only the app knows about (e.g. a Mongo duplicate key), or returns undefined to pass it on. Tried
 * after trest's own exceptions and before the generic fallbacks.
 */
export type ErrorMapper = (err: unknown) => NormalisedError | undefined;

export function toApiError(err: unknown, mappers: readonly ErrorMapper[] = []): NormalisedError {
  if (isServerHttpException(err)) {
    const content = err.content as Partial<ApiError> | undefined;
    const status = err.status;
    return {
      status,
      body: {
        message: content?.message ?? STATUS_CODES[status] ?? 'Error',
        ...(content?.code ? { code: content.code } : {}),
        ...(content?.details ? { details: content.details } : {}),
      },
      unexpected: status >= 500,
    };
  }

  if (isServerPrepareException(err)) {
    const details = prepareDetails(err);
    if (details) {
      return {
        status: 400,
        body: {
          message: (details.fields as ReqValidationApiErrorDetail[])
            .map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
            .join('; '),
          details,
        },
        unexpected: false,
      };
    }
    return { status: 400, body: { message: 'Invalid request.' }, unexpected: false };
  }

  for (const mapper of mappers) {
    const mapped = mapper(err);
    if (mapped) return mapped;
  }

  // Koa / koa-body http-errors, e.g. malformed JSON (400) or an oversize body (413).
  const httpError = err as { status?: unknown; expose?: unknown; message?: unknown } | null;
  if (typeof httpError?.status === 'number' && httpError.status >= 400 && httpError.status < 500) {
    const status = httpError.status;
    const message =
      httpError.expose && typeof httpError.message === 'string' ? httpError.message : STATUS_CODES[status];
    return { status, body: { message: message ?? 'Request failed.' }, unexpected: false };
  }

  return { status: 500, body: { message: 'Internal server error.' }, unexpected: true };
}
