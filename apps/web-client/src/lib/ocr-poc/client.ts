import { isClientException, TRestClient } from '@jig-software/trest-client';

import { type OcrJob, OcrJobPayload, ocrPocContract, OcrPocErrorRes } from './api';

export type { OcrJob, OcrObservation, OcrState } from './api';

/** Vite proxies `/poc-api` to the PoC's `/api` and strips the browser origin; see `vite.config.ts`. */
const OCR_POC_BASE = new URL('/poc-api', globalThis.location?.origin ?? 'http://localhost').toString();

/** The standalone SAIF OCR PoC server, which still runs FS251 extraction; it is not this project's API. */
export const ocrPocClient = new TRestClient(ocrPocContract, OCR_POC_BASE);

const UNREACHABLE = 'The OCR service is unreachable. Start the PoC server on port 4317.';

export class OcrPocError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'OcrPocError';
    this.status = status;
  }
}

/** A PoC failure as one readable message; PoC errors are `{ error }` bodies, not core API errors. */
export function toOcrPocError(error: unknown): OcrPocError {
  if (!isClientException(error) || error.kind === 'request') return new OcrPocError(UNREACHABLE);
  if (error.kind === 'prepare') return new OcrPocError('The request was not sent because its input is invalid.');
  if (error.kind !== 'response') return new OcrPocError('The OCR service returned an unexpected response.');
  const body = OcrPocErrorRes.safeParse(error.error);
  if (body.success) return new OcrPocError(body.data.error, error.status);
  // The dev proxy answers 5xx without a PoC error body when the PoC is not listening.
  if (error.status >= 500) return new OcrPocError(UNREACHABLE, error.status);
  return new OcrPocError(`Request failed (${error.status}).`, error.status);
}

/** Throw PoC failures as `OcrPocError` so TanStack Query reports them. No PoC endpoint answers `null`. */
export async function unwrap<T>(pending: Promise<[unknown, null] | [null, T]>): Promise<T> {
  const [error, result] = await pending;
  if (result === null) throw toOcrPocError(error);
  return result;
}

/** Source files and exports open in a new tab, so they are plain links rather than client actions. */
export function sourceUrl(source: string, page?: number) {
  return `${OCR_POC_BASE}/source?${new URLSearchParams({ source })}${page ? `#page=${page}` : ''}`;
}

export function exportUrl(pocContractId: string) {
  return `${OCR_POC_BASE}/export?${new URLSearchParams({ contractId: pocContractId })}`;
}

/** The sources a job processes, read from its JSON payload; none when the payload is missing or unreadable. */
export function jobSources(job: OcrJob): string[] {
  if (!job.payload) return [];
  try {
    const payload = OcrJobPayload.safeParse(JSON.parse(job.payload));
    return payload.success ? payload.data.sources : [];
  } catch {
    return [];
  }
}
