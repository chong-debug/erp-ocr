import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';

/**
 * Client for the standalone SAIF OCR PoC server (not this project's API).
 *
 * Vite proxies `/poc-api` to the PoC's `/api` during development; see `vite.config.ts`. The PoC reports failures as
 * `{ error }`, accepts raw upload bodies and needs `X-Poc-Request: 1` on writes, so it does not use tREST contracts.
 */
const BASE = '/poc-api';
const UNREACHABLE = 'The OCR service is unreachable. Start the PoC server on port 4317.';

export class OcrPocError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'OcrPocError';
    this.status = status;
  }
}

const Contract = z.object({
  id: z.string(),
  number: z.string().nullish(),
  title: z.string(),
  confirmed: z.number().nullish(),
});
export type OcrContract = z.infer<typeof Contract>;

const Job = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  progress: z.string().nullish(),
  error: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string().nullish(),
  payload: z.string().optional(),
});
export type OcrJob = z.infer<typeof Job>;

const Document = z.object({
  id: z.string(),
  kind: z.string(),
  original_name: z.string(),
  source: z.string(),
  version: z.number(),
  active: z.number(),
  created_at: z.string(),
  processed_at: z.string().nullish(),
});
export type OcrDocument = z.infer<typeof Document>;

const Location = z.object({
  id: z.string(),
  item: z.string(),
  name: z.string(),
  region: z.string().default(''),
  structureId: z.string().nullish(),
  warnings: z.array(z.string()).default([]),
});
export type OcrLocation = z.infer<typeof Location>;

const TenderReport = z.object({
  source: z.string().optional(),
  status: z.string().optional(),
  locations: z.array(Location).default([]),
  warnings: z.array(z.string()).default([]),
  failedPages: z.array(z.number()).default([]),
  nonTablePages: z.array(z.number()).default([]),
});

const TenderRun = z.object({
  id: z.string(),
  created_at: z.string(),
  status: z.string(),
  report: TenderReport,
});
export type OcrTenderRun = z.infer<typeof TenderRun>;

const Observation = z.object({
  id: z.string(),
  source: z.string(),
  page: z.number(),
  endPage: z.number().optional(),
  serial: z.string().nullable(),
  premises: z.string(),
  client: z.string(),
  method: z.string(),
  warnings: z.array(z.string()).default([]),
  superseded: z.boolean().optional(),
  match: z.object({ status: z.string() }).nullish(),
});
export type OcrObservation = z.infer<typeof Observation>;

const State = z.object({
  contract: Contract.nullish(),
  activeTasks: z.array(Job.partial({ created_at: true }).extend({ contract_id: z.string().optional() })),
  locations: z.array(Location),
  observations: z.array(Observation),
  documents: z.array(Document),
  jobs: z.array(Job),
  tenderRuns: z.array(TenderRun),
  ai: z.object({ configured: z.boolean(), selections: z.record(z.string(), z.string().nullish()).nullish() }),
});
export type OcrState = z.infer<typeof State>;

const UploadResult = z.object({
  action: z.string(),
  message: z.string().optional(),
  document: Document,
});
export type OcrUploadResult = z.infer<typeof UploadResult>;

async function request<T>(schema: z.ZodType<T>, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new OcrPocError(UNREACHABLE);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    // The dev proxy answers 5xx without a JSON body when the PoC is not listening.
    if (body === null && response.status >= 500) throw new OcrPocError(UNREACHABLE, response.status);
    const message = z.object({ error: z.string() }).safeParse(body);
    throw new OcrPocError(
      message.success ? message.data.error : `Request failed (${response.status}).`,
      response.status,
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new OcrPocError('The OCR service returned an unexpected response.', response.status);
  return parsed.data;
}

function post<T>(schema: z.ZodType<T>, path: string, body: unknown) {
  return request(schema, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Poc-Request': '1' },
    body: JSON.stringify(body),
  });
}

export const ocrKeys = {
  all: ['ocr-poc'] as const,
  contracts: () => [...ocrKeys.all, 'contracts'] as const,
  state: (contractId: string) => [...ocrKeys.all, 'state', contractId] as const,
};

export function contractsQuery() {
  return queryOptions({
    queryKey: ocrKeys.contracts(),
    queryFn: () => request(z.array(Contract), '/contracts'),
    retry: false,
  });
}

/** Poll quickly while the PoC is processing, slowly otherwise. */
export function stateQuery(contractId: string) {
  return queryOptions({
    queryKey: ocrKeys.state(contractId),
    queryFn: () => request(State, `/state?${new URLSearchParams({ contractId })}`),
    refetchInterval: (query) => (query.state.data?.activeTasks.length ? 3_000 : 30_000),
    retry: false,
  });
}

export function createContract(input: { number: string; title: string }) {
  return post(Contract, '/contracts', { id: input.number, title: input.title });
}

export function uploadDocument(contractId: string, kind: 'tender' | 'certificates', file: File) {
  const query = new URLSearchParams({ contractId, kind, filename: file.name });
  return request(UploadResult, `/uploads?${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Poc-Request': '1' },
    body: file,
  });
}

const Queued = z.object({ id: z.string() });

export function queueTenderExtraction(contractId: string, source: string) {
  return post(Queued, '/jobs', { kind: 'tender', contractId, sources: [source], tender: { action: 'parse' } });
}

/** `referenceOnly` runs free local OCR; otherwise the PoC makes paid vision-model calls. */
export function queueCertificateOcr(
  contractId: string,
  sources: string[],
  referenceOnly: boolean,
  fs251Vision?: string,
) {
  return post(Queued, '/jobs', {
    kind: 'certificates',
    contractId,
    sources,
    limit: 100,
    pageLimit: 80,
    referenceOnly,
    ...(referenceOnly || !fs251Vision ? {} : { models: { fs251Vision } }),
  });
}

export function resumeJob(jobId: string) {
  return post(z.object({ ok: z.boolean() }), `/jobs/${encodeURIComponent(jobId)}/resume`, {});
}

export function adoptTenderRun(contractId: string, runId: string) {
  return post(z.object({ ok: z.boolean() }), `/tender-runs/${encodeURIComponent(runId)}/adopt`, { contractId });
}

export function confirmLocations(contractId: string) {
  return post(z.object({ ok: z.boolean() }), '/contracts/confirm', { contractId });
}

export function sourceUrl(source: string, page?: number) {
  return `${BASE}/source?${new URLSearchParams({ source })}${page ? `#page=${page}` : ''}`;
}

export function exportUrl(contractId: string, acceptedOnly = false) {
  return `${BASE}/export?${new URLSearchParams({ contractId, ...(acceptedOnly ? { accepted: '1' } : {}) })}`;
}
