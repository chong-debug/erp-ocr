import { authContract, AuthApiError } from '@erp-ocr/contract/auth';
import { CoreApiError } from '@erp-ocr/contract/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '../src/api/client';
import { apiErrorFields, apiErrorView } from '../src/api/errors';
import { notifyMutationError } from '../src/notifications/apiErrors';

const { customToast } = vi.hoisted(() => ({ customToast: vi.fn() }));

vi.mock('sonner', () => ({ toast: { custom: customToast, dismiss: vi.fn() } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function apiResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function localLoginError(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => apiResponse(status, body)),
  );
  const [error] = await apiClient(authContract).actions.localLogin({ username: 'alice', password: 'secret' });
  expect(error).toBeTruthy();
  return error;
}

describe('API error presentation classification', () => {
  it('recognizes service-owned auth codes', async () => {
    const error = await localLoginError(401, {
      message: 'Invalid credentials.',
      code: 'auth.invalid_credentials',
    });

    expect(apiErrorView(error)).toEqual({ kind: 'application', code: 'auth.invalid_credentials', status: 401 });
  });

  it('uses HTTP status for generic failures and extracts validation fields', async () => {
    const error = await localLoginError(400, {
      message: 'username: Use 3–100 characters.',
      details: { fields: [{ path: 'username', message: 'Use 3–100 characters.' }] },
    });

    expect(apiErrorView(error)).toEqual({ kind: 'http', status: 400 });
    expect(apiErrorFields(error)).toEqual([{ path: 'username', message: 'Use 3–100 characters.' }]);
  });

  it('keeps field validation out of global mutation toasts and toasts other mutation failures', async () => {
    const validationError = await localLoginError(400, {
      message: 'Invalid username.',
      details: { fields: [{ path: 'username', message: 'Required.' }] },
    });
    expect(notifyMutationError(validationError)).toBe(false);
    expect(customToast).not.toHaveBeenCalled();

    const otherError = await localLoginError(429, { message: 'Slow down.' });
    expect(notifyMutationError(otherError)).toBe(true);
    expect(customToast).toHaveBeenCalledTimes(1);
    expect(customToast.mock.calls[0]?.[1]).toMatchObject({ duration: 8000, position: 'bottom-right' });
  });

  it('validates code details against the owning service schema', () => {
    expect(
      CoreApiError.safeParse({
        message: 'Duplicate username.',
        code: 'core.username_already_exists',
      }).success,
    ).toBe(true);
    expect(
      CoreApiError.safeParse({
        message: 'Duplicate username.',
        code: 'core.username_already_exists',
        details: { unexpected: true },
      }).success,
    ).toBe(false);
    expect(AuthApiError.safeParse({ message: 'Nope.', code: 'core.username_already_exists' }).success).toBe(false);
  });

  it('allows generic detail objects while reserving fields for request validation', () => {
    expect(AuthApiError.safeParse({ message: 'Unavailable.', details: { reason: 'maintenance' } }).success).toBe(true);
    expect(
      AuthApiError.safeParse({
        message: 'Invalid username.',
        details: { fields: [{ path: 'username', message: 'Required.' }] },
      }).success,
    ).toBe(true);
    expect(
      AuthApiError.safeParse({
        message: 'Invalid username.',
        details: { fields: [{ path: 2, message: 'Required.' }] },
      }).success,
    ).toBe(false);
  });

  it('classifies transport and invalid-response failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('connection refused'))),
    );
    const [networkError] = await apiClient(authContract).actions.localLogin({ username: 'alice', password: 'secret' });
    expect(apiErrorView(networkError)).toEqual({ kind: 'network' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => apiResponse(200, { kind: 'authenticated' })),
    );
    const [parseError] = await apiClient(authContract).actions.localLogin({ username: 'alice', password: 'secret' });
    expect(apiErrorView(parseError)).toEqual({ kind: 'unexpected-response' });
  });
});
