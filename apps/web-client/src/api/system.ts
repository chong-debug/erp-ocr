import { systemContract, ReadyResponse } from '@erp-ocr/contract/shared';
import { queryOptions } from '@tanstack/react-query';

import { apiClient } from './client';
import { attachApiErrorContext } from './errors';

const systemApi = apiClient(systemContract);

export async function fetchHealth() {
  const res = await systemApi.actions.checkHealth();
  const [error, health] = res;
  if (error) throw attachApiErrorContext(error, res.ctx);
  return health;
}

export async function fetchReadiness() {
  const res = await systemApi.actions.checkReady();
  const [error, readiness] = res;
  if (!error) return readiness;
  // Readiness is a probe-specific exception to the normalized API error envelope: 503 marks not-ready, while ReadyResponse carries dependency state.
  if (error.kind === 'response' && error.status === 503) {
    const parsed = ReadyResponse.safeParse(error.error);
    if (parsed.success) return parsed.data;
  }
  throw attachApiErrorContext(error, res.ctx);
}

export const healthQuery = () =>
  queryOptions({
    queryKey: ['system', 'health'] as const,
    queryFn: fetchHealth,
    refetchInterval: 30_000,
    retry: 1,
  });

export const readinessQuery = () =>
  queryOptions({
    queryKey: ['system', 'readiness'] as const,
    queryFn: fetchReadiness,
    refetchInterval: 10_000,
    retry: 1,
  });
