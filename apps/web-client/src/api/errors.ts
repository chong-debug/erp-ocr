import type { AuthApiErrorCode } from '@erp-ocr/contract/auth';
import type { CoreApiErrorCode } from '@erp-ocr/contract/core';
import { ApiError, ReqValidationApiErrorDetail } from '@erp-ocr/contract/shared';
import { isClientException } from '@jig-software/trest-client';

export type ApplicationApiErrorCode = AuthApiErrorCode | CoreApiErrorCode;

/** These client failures indicate invalid call setup or a contract/runtime mismatch, so retries cannot help. */
export function isNonRetryableClientError(error: unknown): boolean {
  return (
    isClientException(error) &&
    (error.kind === 'prepare' || error.kind === 'parse' || error.kind === 'init' || error.kind === 'unknown')
  );
}

export interface ApiErrorRequestContext {
  path: string;
  status?: number;
  correlationId?: string;
}

export type ApiErrorView =
  | { kind: 'application'; code: ApplicationApiErrorCode; status: number; details?: Record<string, unknown> }
  | { kind: 'http'; status: number }
  | { kind: 'network' }
  | { kind: 'prepare' }
  | { kind: 'unexpected-response' }
  | { kind: 'unknown' };

const requestContexts = new WeakMap<object, ApiErrorRequestContext>();

/** Preserve non-sensitive request diagnostics before throwing a tREST exception to query/mutation handling. */
export function attachApiErrorContext<T>(error: T, context: { url: URL; response?: Response }): T {
  if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
    requestContexts.set(error, {
      path: context.url.pathname,
      ...(context.response ? { status: context.response.status } : {}),
      ...(context.response?.headers.get('x-correlation-id')
        ? { correlationId: context.response.headers.get('x-correlation-id')! }
        : {}),
    });
  }
  return error;
}

function detailsOf(error: unknown): Record<string, unknown> | undefined {
  const parsed = ApiError.safeParse(error);
  return parsed.success ? parsed.data.details : undefined;
}

export function apiErrorView(error: unknown): ApiErrorView {
  if (!isClientException(error)) return { kind: 'unknown' };
  if (error.kind === 'prepare') return { kind: 'prepare' };
  if (error.kind === 'parse') return { kind: 'unexpected-response' };
  if (error.kind === 'request') return { kind: 'network' };
  if (error.kind !== 'response') return { kind: 'unknown' };

  const parsed = ApiError.safeParse(error.error);
  if (parsed.success && parsed.data.code) {
    const details = detailsOf(error.error);
    return {
      kind: 'application',
      code: parsed.data.code as ApplicationApiErrorCode,
      status: error.status,
      ...(details ? { details } : {}),
    };
  }

  return { kind: 'http', status: error.status };
}

export function apiErrorDiagnostics(error: unknown) {
  const view = apiErrorView(error);
  const context =
    error !== null && (typeof error === 'object' || typeof error === 'function')
      ? requestContexts.get(error)
      : undefined;
  return {
    category: view.kind,
    ...(context?.path ? { path: context.path } : {}),
    ...('status' in view ? { status: view.status } : context?.status ? { status: context.status } : {}),
    ...(view.kind === 'application' ? { code: view.code } : {}),
    ...(context?.correlationId ? { correlationId: context.correlationId } : {}),
  };
}

export function apiErrorMessageText(
  view: ApiErrorView,
  messages: {
    http: (status: number) => string;
    application: (code: ApplicationApiErrorCode, status: number) => string;
    network: string;
    administrator: string;
    unknown: string;
  },
): string {
  if (view.kind === 'application') return messages.application(view.code, view.status);
  if (view.kind === 'http') return messages.http(view.status);
  if (view.kind === 'network') return messages.network;
  if (view.kind === 'prepare' || view.kind === 'unexpected-response') return messages.administrator;
  return messages.unknown;
}

export function apiErrorFields(error: unknown) {
  if (!isClientException(error) || error.kind !== 'response') return [];
  const parsed = ApiError.safeParse(error.error);
  if (!parsed.success || !parsed.data.details || !('fields' in parsed.data.details)) return [];
  const fields = ReqValidationApiErrorDetail.array().safeParse(parsed.data.details.fields);
  return fields.success ? fields.data : [];
}

export function hasApiErrorFields(error: unknown): boolean {
  return apiErrorFields(error).length > 0;
}

/** Whether the API answered that the requested record does not exist. */
export function isNotFound(error: unknown): boolean {
  const view = apiErrorView(error);
  return 'status' in view && view.status === 404;
}

/** Query retry for a record looked up by ID: an unknown ID stays unknown, other failures retry as by default. */
export const retryUnlessNotFound = (failures: number, error: unknown) =>
  !isNotFound(error) && !isNonRetryableClientError(error) && failures < 3;
