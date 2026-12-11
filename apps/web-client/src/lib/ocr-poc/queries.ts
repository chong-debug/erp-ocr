import { isClientException } from '@jig-software/trest-client';
import { queryOptions } from '@tanstack/react-query';

import { OcrPocErrorRes, OcrUploadResult } from './api';
import { OCR_POC_BASE, ocrPocClient } from './client';

export type { OcrContract, OcrDocument, OcrJob, OcrObservation, OcrState, OcrUploadResult } from './api';

/** Queries and actions for the standalone SAIF OCR PoC server (not this project's API). */
const UNREACHABLE = 'The OCR service is unreachable. Start the PoC server on port 4317.';

export class OcrPocError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'OcrPocError';
    this.status = status;
  }
}

function toOcrPocError(error: unknown): OcrPocError {
  if (!isClientException(error) || error.kind === 'request') return new OcrPocError(UNREACHABLE);
  if (error.kind === 'prepare') return new OcrPocError('The request was not sent because its input is invalid.');
  if (error.kind !== 'response') return new OcrPocError('The OCR service returned an unexpected response.');
  const body = OcrPocErrorRes.safeParse(error.error);
  if (body.success) return new OcrPocError(body.data.error, error.status);
  // The dev proxy answers 5xx without a PoC error body when the PoC is not listening.
  if (error.status >= 500) return new OcrPocError(UNREACHABLE, error.status);
  return new OcrPocError(`Request failed (${error.status}).`, error.status);
}

async function unwrap<T>(pending: Promise<[unknown, null] | [null, T]>): Promise<T> {
  const [error, result] = await pending;
  if (error) throw toOcrPocError(error);
  return result as T;
}

export const ocrKeys = {
  all: ['ocr-poc'] as const,
  state: (contractId: string) => [...ocrKeys.all, 'state', contractId] as const,
};

/** Poll quickly while the PoC is processing, slowly otherwise. */
export function stateQuery(contractId: string) {
  return queryOptions({
    queryKey: ocrKeys.state(contractId),
    queryFn: () => unwrap(ocrPocClient.actions.getState({ contractId })),
    refetchInterval: (query) => (query.state.data?.activeTasks.length ? 3_000 : 30_000),
    retry: false,
  });
}

export function createContract(input: { number: string; title: string }) {
  return unwrap(ocrPocClient.actions.createContract({ id: input.number, title: input.title }));
}

export async function uploadDocument(contractId: string, kind: 'tender' | 'certificates', file: File) {
  const [error, result] = await ocrPocClient.actions.uploadDocument({ contractId, kind, filename: file.name }, file);
  if (!error) return result;
  // An unchanged file is not a failure: the contract declares that 200 answer as an error status.
  if (error.kind === 'response' && error.status === 200) return OcrUploadResult.parse(error.error);
  throw toOcrPocError(error);
}

/** `referenceOnly` runs free local OCR; otherwise the PoC makes paid vision-model calls. */
export function queueCertificateOcr(
  contractId: string,
  sources: string[],
  referenceOnly: boolean,
  fs251Vision?: string,
) {
  return unwrap(
    ocrPocClient.actions.queueJob({
      kind: 'certificates',
      contractId,
      sources,
      limit: 100,
      pageLimit: 80,
      referenceOnly,
      ...(referenceOnly || !fs251Vision ? {} : { models: { fs251Vision } }),
    }),
  );
}

export function resumeJob(jobId: string) {
  return unwrap(ocrPocClient.actions.resumeJob(jobId));
}

/** Source files and exports open in a new tab, so they are plain links rather than client actions. */
export function sourceUrl(source: string, page?: number) {
  return `${OCR_POC_BASE}/source?${new URLSearchParams({ source })}${page ? `#page=${page}` : ''}`;
}

export function exportUrl(contractId: string, acceptedOnly = false) {
  return `${OCR_POC_BASE}/export?${new URLSearchParams({ contractId, ...(acceptedOnly ? { accepted: '1' } : {}) })}`;
}
