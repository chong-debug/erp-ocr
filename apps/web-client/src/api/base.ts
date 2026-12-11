/** The browser API is same-origin; Vite and the production site route `/api` to the API servers. */
export const BASE = new URL('/api/v1', globalThis.location?.origin ?? 'http://localhost').toString();
