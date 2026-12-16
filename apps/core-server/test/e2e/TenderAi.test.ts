import { JobTimeoutError } from '@erp-ocr/jobs';
import { container, Provider } from '@jig-software/mini-di';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  type BudgetSummary,
  type ModelInfo,
  OpenRouterError,
  OpenRouterService,
  type StructuredRequest,
} from '../../src/fs251/openRouter';
import { TenderExtractionHandler } from '../../src/jobs/tenderExtraction';
import { HEALTH_VENUE_TENDER, PREMISES_TENDER } from '../fixtures/tenderPdf';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const json = { 'content-type': 'application/json' };

const model = (id: string, inputs: string[], prompt: string): ModelInfo => ({
  id,
  name: id,
  context_length: 1000,
  architecture: { input_modalities: inputs, output_modalities: ['text'] },
  supported_parameters: ['structured_outputs'],
  pricing: { prompt, completion: prompt },
});
const TEXT_MODEL = model('deepseek/chat', ['text'], '0.0000002');
const VISION_MODEL = model('qwen/vl', ['text', 'image'], '0.000001');

/** OpenRouter without the network: two models, fixed funds and stage-driven answers, with a response cache. */
class FakeOpenRouter extends OpenRouterService {
  calls: string[] = [];
  failNext = false;
  /** `stage:model` that times out, like a model that never answers. */
  timeout: string | null = null;
  /** Runs before a paid request, such as the worker's time limit passing. */
  beforeCall: (() => void) | null = null;
  cache = new Map<string, string>();

  override get configured() {
    return true;
  }

  override get allowedFamilies() {
    return ['deepseek', 'qwen'];
  }

  override async models(needsImages: boolean): Promise<ModelInfo[]> {
    return needsImages ? [VISION_MODEL] : [TEXT_MODEL, VISION_MODEL];
  }

  override async model(id: string, needsImages: boolean): Promise<ModelInfo> {
    const found = (await this.models(needsImages)).find((m) => m.id === id);
    if (!found) throw new OpenRouterError(`The model ${id} is unavailable.`);
    return found;
  }

  override async budget(): Promise<BudgetSummary> {
    return {
      status: 'ready',
      remaining: 5,
      limit: 10,
      limitReset: 'monthly',
      committed: 1,
      settled: 1,
      pending: 0,
      error: null,
    };
  }

  override async structuredCall<T>(request: StructuredRequest<T>) {
    const key = `${request.modelId}:${request.cacheKey}`;
    const hit = this.cache.get(key);
    if (hit) return { output: request.schema.parse(JSON.parse(hit)), raw: null, cached: true };
    if (this.failNext) {
      this.failNext = false;
      throw new OpenRouterError('Remaining API key budget cannot cover the conservative request bound.');
    }
    this.calls.push(`${request.stage}:${request.modelId}`);
    this.beforeCall?.();
    request.signal?.throwIfAborted();
    if (this.timeout === `${request.stage}:${request.modelId}`) {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    const answer = request.stage.startsWith('tender-discovery')
      ? { ranges: [{ start: 1, end: 1, reason: 'Schedule' }], inspectPages: [], rationale: 'Found', warnings: [] }
      : { pages: [] };
    const output = request.schema.parse(answer);
    this.cache.set(key, JSON.stringify(output));
    return { output, raw: null, cached: false };
  }
}

const openRouter = new FakeOpenRouter();

interface Job {
  jobId: string;
  status: string;
  action: string;
  models: { discovery: string | null; extraction: string | null };
  rerunOf: string | null;
  modelFallback: { from: string; to: string; stage: string; approvedAt: string | null } | null;
  currentPhase: string;
  files: string[];
  errorMessage: string | null;
  result: { status: string; locationCount: number; requests: number } | null;
}

const submit = (contractId: string, bytes: Uint8Array<ArrayBuffer>, action?: string) => {
  const form = new FormData();
  form.set('contractId', contractId);
  if (action) form.set('action', action);
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), 'tender.pdf');
  return api.fetch('/api/v1/tender/jobs', { method: 'POST', body: form });
};

const createContract = async (jobNumber: string) => {
  const response = await api.fetch('/api/v1/service-contracts', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ jobNumber, name: jobNumber }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { _id: string })._id;
};

const setModels = (body: Record<string, string | null>) =>
  api.fetch('/api/v1/tender/ai/models', { method: 'PUT', headers: json, body: JSON.stringify(body) });

const runJob = async (jobId: string) =>
  (await container.resolve(TenderExtractionHandler)).run(jobId, { signal: new AbortController().signal });

const job = async (jobId: string) => (await (await api.fetch(`/api/v1/tender/jobs/${jobId}/progress`)).json()) as Job;

const rerun = (jobId: string, action: string) =>
  api.fetch(`/api/v1/tender/jobs/${jobId}/rerun`, { method: 'POST', headers: json, body: JSON.stringify({ action }) });

const list = async (type: string, contract: string) =>
  (await (await api.fetch(`/api/v1/tender/jobs?type=${type}&contractId=${contract}`)).json()) as Job[];

beforeAll(async () => {
  api = await prepareTestApi({}, [Provider.value(OpenRouterService, openRouter), TenderExtractionHandler]);
  await api.start();
  await api.seedUser();
  await api.login();
});

beforeEach(() => {
  openRouter.calls = [];
  openRouter.cache.clear();
  openRouter.timeout = null;
  openRouter.beforeCall = null;
});

afterAll(async () => {
  await api?.close();
});

describe('tender AI settings', () => {
  it('lists text and image models with prices, the families and the funds', async () => {
    const response = await api.fetch('/api/v1/tender/ai');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      configured: true,
      discoveryModel: null,
      extractionModel: null,
      discoveryModels: [{ id: 'deepseek/chat', promptPrice: 0.2 }, { id: 'qwen/vl' }],
      extractionModels: [{ id: 'qwen/vl', promptPrice: 1, completionPrice: 1 }],
      allowedFamilies: ['deepseek', 'qwen'],
      budget: { status: 'ready', remaining: 5, limitReset: 'monthly', settled: 1 },
    });
  });

  it('refuses an extraction model that cannot read images, and a paid upload before models are chosen', async () => {
    expect((await setModels({ extractionModel: 'deepseek/chat' })).status).toBe(400);
    const contract = await createContract('AI-NOMODEL');
    const refused = await submit(contract, PREMISES_TENDER, 'ai');
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      message: expect.stringContaining('Choose a tender extraction model'),
    });
    expect(await api.db.collection('userFiles').countDocuments()).toBe(0);
  });

  it('requires settings:update to choose the models', async () => {
    await api.seedUser([], 'reader');
    await api.login('reader');
    try {
      expect((await api.fetch('/api/v1/tender/ai')).status).toBe(200);
      expect((await setModels({ discoveryModel: 'deepseek/chat' })).status).toBe(403);
    } finally {
      await api.login();
    }
  });
});

describe('paid tender jobs', () => {
  beforeAll(async () => {
    const chosen = await setModels({ discoveryModel: 'deepseek/chat', extractionModel: 'qwen/vl' });
    expect(chosen.status).toBe(200);
    expect(await chosen.json()).toMatchObject({ discoveryModel: 'deepseek/chat', extractionModel: 'qwen/vl' });
  });

  it('runs with the models the job was submitted with', async () => {
    const contract = await createContract('AI-MODELS');
    const response = await submit(contract, PREMISES_TENDER, 'ai');
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    // Changing the shared setting afterwards does not change the queued job.
    expect((await setModels({ discoveryModel: 'qwen/vl' })).status).toBe(200);

    await runJob(jobId);

    expect(await job(jobId)).toMatchObject({
      status: 'done',
      action: 'ai',
      models: { discovery: 'deepseek/chat', extraction: 'qwen/vl' },
    });
    expect(openRouter.calls[0]).toBe('tender-discovery:deepseek/chat');
    await setModels({ discoveryModel: 'deepseek/chat' });
  });

  it('refuses the removed Learn and Direct actions', async () => {
    const contract = await createContract('AI-REMOVED');
    const files = await api.db.collection('userFiles').countDocuments();
    expect((await submit(contract, PREMISES_TENDER, 'learn')).status).toBe(400);
    expect((await submit(contract, PREMISES_TENDER, 'direct')).status).toBe(400);
    expect(await api.db.collection('userFiles').countDocuments()).toBe(files);
  });

  it('has the models find and read the pages of an AI upload, even when a template fits', async () => {
    const contract = await createContract('AI-UPLOAD');
    const response = await submit(contract, HEALTH_VENUE_TENDER, 'ai');
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    expect(await job(jobId)).toMatchObject({
      action: 'ai',
      models: { discovery: 'deepseek/chat', extraction: 'qwen/vl' },
    });

    await runJob(jobId);

    expect(openRouter.calls[0]).toBe('tender-discovery:deepseek/chat');
  });

  it('offers the discovery model when the extraction model gives no answer, and uses it once approved', async () => {
    const contract = await createContract('AI-FALLBACK');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER, 'ai')).json()) as { jobId: string };
    openRouter.timeout = 'tender-discovery-refinement:qwen/vl';

    await runJob(jobId);

    expect(await job(jobId)).toMatchObject({
      status: 'failed',
      currentPhase: 'Waiting for approval to use the discovery model',
      errorMessage: expect.stringContaining('gave no answer'),
      modelFallback: { from: 'qwen/vl', to: 'deepseek/chat', stage: 'tender-discovery-refinement', approvedAt: null },
    });
    expect(openRouter.calls).toEqual(['tender-discovery:deepseek/chat', 'tender-discovery-refinement:qwen/vl']);

    const approve = () => api.fetch(`/api/v1/tender/jobs/${jobId}/model-fallback`, { method: 'POST' });
    expect((await approve()).status).toBe(202);
    expect((await approve()).status).toBe(409);
    const approved = await job(jobId);
    expect(approved).toMatchObject({
      status: 'queued',
      models: { discovery: 'deepseek/chat', extraction: 'deepseek/chat' },
    });
    expect(approved.modelFallback?.approvedAt).toEqual(expect.any(String));

    openRouter.calls = [];
    await runJob(jobId);

    // The discovery answer is reused; the step that got no answer runs again on the discovery model.
    expect(openRouter.calls.slice(0, 1)).toEqual(['tender-discovery-refinement:deepseek/chat']);
    expect((await job(jobId)).status).toBe('done');
  });

  it('fails a run past its time limit, so it waits to be resumed instead of being retried', async () => {
    const contract = await createContract('AI-TIME-LIMIT');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER, 'ai')).json()) as { jobId: string };
    const controller = new AbortController();
    openRouter.beforeCall = () => controller.abort(new JobTimeoutError());
    const handler = await container.resolve(TenderExtractionHandler);

    await handler.run(jobId, { signal: controller.signal });

    expect(await job(jobId)).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('Resume it') });
    // The worker's own retry leaves the failed job alone.
    openRouter.beforeCall = null;
    openRouter.calls = [];
    await runJob(jobId);
    expect(openRouter.calls).toEqual([]);
    expect((await job(jobId)).status).toBe('failed');
  });

  it('declines a pending model fallback when the job is resumed as it was', async () => {
    const contract = await createContract('AI-FALLBACK-DECLINE');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER, 'ai')).json()) as { jobId: string };
    openRouter.timeout = 'tender-discovery-refinement:qwen/vl';
    await runJob(jobId);
    expect((await job(jobId)).modelFallback).not.toBeNull();

    expect((await api.fetch(`/api/v1/tender/jobs/${jobId}/resume`, { method: 'POST' })).status).toBe(202);

    expect(await job(jobId)).toMatchObject({ modelFallback: null, models: { extraction: 'qwen/vl' } });
    expect((await api.fetch(`/api/v1/tender/jobs/${jobId}/model-fallback`, { method: 'POST' })).status).toBe(409);
  });

  it('re-runs a finished job as a new job on the same files', async () => {
    const contract = await createContract('AI-RERUN');
    const first = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
    await runJob(first.jobId);
    expect(openRouter.calls).toEqual([]);

    const response = await rerun(first.jobId, 'ai');
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    await runJob(jobId);

    const again = await job(jobId);
    expect(again).toMatchObject({ status: 'done', action: 'ai', rerunOf: first.jobId });
    expect(again.files).toEqual((await job(first.jobId)).files);
    expect(openRouter.calls[0]).toBe('tender-discovery:deepseek/chat');

    // Deleting the earlier job keeps the files the re-run still uses.
    expect((await api.fetch(`/api/v1/tender/jobs/${first.jobId}/progress`, { method: 'DELETE' })).status).toBe(200);
    expect((await api.fetch(`/api/v1/user-files/${again.files[0]}/content`)).status).toBe(200);
  });

  it("re-runs with the earlier job's models, else the shared ones, else the first listed", async () => {
    const contract = await createContract('AI-RERUN-MODELS');
    const paid = (await (await submit(contract, PREMISES_TENDER, 'ai')).json()) as { jobId: string };
    const free = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
    await runJob(paid.jobId);
    await runJob(free.jobId);
    expect((await setModels({ discoveryModel: 'qwen/vl' })).status).toBe(200);

    const fromEarlier = (await (await rerun(paid.jobId, 'ai')).json()) as { jobId: string };
    expect((await job(fromEarlier.jobId)).models).toEqual({ discovery: 'deepseek/chat', extraction: 'qwen/vl' });
    const fromSettings = (await (await rerun(free.jobId, 'ai')).json()) as { jobId: string };
    expect((await job(fromSettings.jobId)).models).toEqual({ discovery: 'qwen/vl', extraction: 'qwen/vl' });

    expect((await setModels({ discoveryModel: null, extractionModel: null })).status).toBe(200);
    try {
      const response = await rerun(free.jobId, 'ai');
      expect(response.status).toBe(202);
      const { jobId } = (await response.json()) as { jobId: string };
      expect((await job(jobId)).models).toEqual({ discovery: 'deepseek/chat', extraction: 'qwen/vl' });
    } finally {
      await setModels({ discoveryModel: 'deepseek/chat', extractionModel: 'qwen/vl' });
    }
  });

  it('refuses re-runs of unfinished jobs and re-runs other than Full AI extraction', async () => {
    const contract = await createContract('AI-RERUN-REFUSED');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
    expect((await rerun(jobId, 'ai')).status).toBe(409);
    await runJob(jobId);
    for (const action of ['parse', 'learn', 'direct']) expect((await rerun(jobId, action)).status).toBe(400);
  });

  it('lists a failed paid job with the finished jobs, where it can be resumed', async () => {
    const contract = await createContract('AI-FAILED');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
    await runJob(jobId);
    const { jobId: aiJob } = (await (await rerun(jobId, 'ai')).json()) as { jobId: string };
    openRouter.failNext = true;

    await runJob(aiJob);

    expect(await job(aiJob)).toMatchObject({
      status: 'failed',
      action: 'ai',
      errorMessage: expect.stringContaining('budget'),
    });
    expect((await list('done', contract)).map((j) => j.jobId)).toEqual([aiJob, jobId]);
    expect(await list('in-progress', contract)).toEqual([]);
    expect((await api.fetch(`/api/v1/tender/jobs/${aiJob}/resume`, { method: 'POST' })).status).toBe(202);
  });
});
