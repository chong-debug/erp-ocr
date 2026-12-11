import { TRestClient } from '@jig-software/trest-client';

import { ocrPocContract } from './api';

/** Vite proxies `/poc-api` to the PoC's `/api` and strips the browser origin; see `vite.config.ts`. */
export const OCR_POC_BASE = new URL('/poc-api', globalThis.location?.origin ?? 'http://localhost').toString();

export const ocrPocClient = new TRestClient(ocrPocContract, OCR_POC_BASE);
