import { TRestClient } from '@jig-software/trest-client';
import type { Contract } from '@jig-software/trest-core';

/** The browser API is same-origin; Vite and the production site route `/api` to the API server. */
export const BASE = new URL('/api/v1', globalThis.location?.origin ?? 'http://localhost').toString();

export function apiClient<TContract extends Contract>(contract: TContract) {
  return new TRestClient(contract, BASE);
}
