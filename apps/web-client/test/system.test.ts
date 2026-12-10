import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchHealth, fetchReadiness } from '../src/api/system';

afterEach(() => vi.unstubAllGlobals());

function apiResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('system API queries', () => {
  it('parses the liveness timestamp through the shared contract', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        apiResponse(200, {
          status: 'UP',
          timestamp: '2026-11-01T10:00:00.000Z',
          version: 'dev',
          commit: 'unknown',
        }),
      ),
    );

    await expect(fetchHealth()).resolves.toEqual({
      status: 'UP',
      timestamp: new Date('2026-11-01T10:00:00.000Z'),
      version: 'dev',
      commit: 'unknown',
    });
  });

  it('returns the contract-validated degraded response from HTTP 503 readiness', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => apiResponse(503, { status: 'degraded', mongo: 'down' })),
    );

    await expect(fetchReadiness()).resolves.toEqual({ status: 'degraded', mongo: 'down' });
  });

  it('returns healthy readiness as query data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => apiResponse(200, { status: 'ok', mongo: 'up' })),
    );
    await expect(fetchReadiness()).resolves.toEqual({ status: 'ok', mongo: 'up' });
  });

  it.each([401, 500])('keeps HTTP %s readiness failures as query errors', async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => apiResponse(status, { message: 'Unavailable' })),
    );
    await expect(fetchReadiness()).rejects.toMatchObject({ kind: 'response', status });
  });

  it('keeps transport failures as query errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('connection refused'))),
    );

    await expect(fetchReadiness()).rejects.toThrow('connection refused');
  });
});
