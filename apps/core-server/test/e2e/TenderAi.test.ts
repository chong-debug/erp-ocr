import { JobTimeoutError } from '@erp-ocr/jobs';
import { TableTemplateBody } from '@erp-ocr/schema';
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
import { TenderKeywordService } from '../../src/providers/TenderKeywordService';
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

const column = (field: string | null, headers: string[], left: number, right: number) => ({
  field,
  headers,
  required: field !== null,
  left,
  right,
  valuePattern: null,
});

/** What a model learns from `PREMISES_TENDER`: No. at x 40, Premises at 120, Quantity at 330 of 595 points. */
const PREMISES_LEARNED = {
  kind: 'table',
  reason: 'A numbered table of premises',
  template: {
    title: 'Premises list',
    columns: [
      column('contractualCode', ['No.'], 0.05, 0.19),
      column('contractualName', ['Premises'], 0.19, 0.5),
      column(null, ['Quantity'], 0.5, 0.7),
    ],
    layouts: [],
    itemPattern: '^P\\d+$',
    rowAlignment: 'center',
    edgePadding: 20,
    excludedRows: [],
    regionRules: [],
    headingRules: [],
    headerlessContinuation: false,
  },
  warnings: [],
};

const DIRECT_ROWS = {
  pages: [
    {
      page: 1,
      role: 'location_schedule',
      rows: [
        {
          item: 'P1',
          name: 'Kwai Chung Depot',
          region: null,
          structureId: null,
          parent: null,
          evidenceQuote: 'P1 Kwai Chung Depot',
          notes: [],
        },
      ],
      continuesBefore: false,
      continuesAfter: false,
      warnings: [],
    },
  ],
};

/** OpenRouter without the network: two models, fixed funds and stage-driven answers, with a response cache. */
class FakeOpenRouter extends OpenRouterService {
  calls: string[] = [];
  /** The answer to `tender-schema-learning`. */
  learning: object = PREMISES_LEARNED;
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
      : request.stage === 'tender-schema-learning'
        ? this.learning
        : request.stage === 'tender-direct-extraction'
          ? DIRECT_ROWS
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
  result: {
    status: string;
    locationCount: number;
    requests: number;
    selectedPages: number[];
    nonTablePages: number[];
    draftTemplates: { templateId: string; version: number }[];
  } | null;
}

const submit = (contractId: string, bytes: Uint8Array<ArrayBuffer>, action?: string, autoExtract?: boolean) => {
  const form = new FormData();
  form.set('contractId', contractId);
  if (action) form.set('action', action);
  if (autoExtract !== undefined) form.set('autoExtract', String(autoExtract));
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

const rerun = (jobId: string, action: string, more: object = {}) =>
  api.fetch(`/api/v1/tender/jobs/${jobId}/rerun`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ action, ...more }),
  });

const send = (method: string, path: string, body?: object) =>
  api.fetch(`/api/v1/tender${path}`, { method, headers: json, ...(body && { body: JSON.stringify(body) }) });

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

  it('takes Learn and Direct only as re-runs of a parsed job, not as uploads', async () => {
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

  it('refuses re-runs of unfinished jobs and chosen pages for Full AI', async () => {
    const contract = await createContract('AI-RERUN-REFUSED');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
    expect((await rerun(jobId, 'ai')).status).toBe(409);
    await runJob(jobId);
    expect((await rerun(jobId, 'ai', { pages: [1] })).status).toBe(400);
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

interface Keyword {
  text: string;
  column: string;
  source: string;
}
const keywords = async () => (await (await send('GET', '/keywords')).json()) as Keyword[];

describe('PoC template learning', () => {
  beforeAll(async () => {
    expect((await setModels({ discoveryModel: 'deepseek/chat', extractionModel: 'qwen/vl' })).status).toBe(200);
  });

  const stored = (templateId: string) => api.db.collection('tenderTableTemplates').findOne({ templateId });

  it('learns a table on a Learn re-run, keeps it for the contract and adds its headers to the keywords', async () => {
    const contract = await createContract('LEARN');
    const parsed = (await (await submit(contract, PREMISES_TENDER)).json()) as { jobId: string };
    await runJob(parsed.jobId);
    expect((await job(parsed.jobId)).result).toMatchObject({ status: 'action_required', locationCount: 0 });
    expect(openRouter.calls).toEqual([]);

    const learn = (await (await rerun(parsed.jobId, 'learn')).json()) as { jobId: string };
    await runJob(learn.jobId);
    const learned = await job(learn.jobId);
    expect(learned).toMatchObject({ action: 'learn', models: { extraction: 'qwen/vl' } });
    expect(learned.result).toMatchObject({ status: 'review_required', locationCount: 2, requests: 1 });
    expect(openRouter.calls).toEqual(['tender-schema-learning:qwen/vl']);
    const [draft] = learned.result!.draftTemplates;
    // It read rows, so it is approved for the contract and its headers join the keyword list.
    expect(await stored(draft.templateId)).toMatchObject({ status: 'approved', version: 1 });
    expect(await keywords()).toEqual(
      expect.arrayContaining([
        { text: 'No.', column: 'contractualCode', source: 'ai' },
        { text: 'Premises', column: 'contractualName', source: 'ai' },
      ]),
    );

    // A free parse now reads the tender, with no model request.
    const again = (await (await rerun(parsed.jobId, 'parse')).json()) as { jobId: string };
    await runJob(again.jobId);
    expect((await job(again.jobId)).result).toMatchObject({ status: 'review_required', locationCount: 2, requests: 0 });

    // The learned layout belongs to this contract: another contract's tender still needs learning.
    const other = await createContract('LEARN-OTHER');
    const elsewhere = (await (await submit(other, PREMISES_TENDER)).json()) as { jobId: string };
    await runJob(elsewhere.jobId);
    expect((await job(elsewhere.jobId)).result).toMatchObject({ status: 'action_required', locationCount: 0 });
  });

  it('keeps a learned template that reads nothing as a draft and adds no keywords', async () => {
    const contract = await createContract('LEARN-MISFIT');
    const misfit = {
      ...PREMISES_LEARNED,
      template: {
        ...PREMISES_LEARNED.template,
        columns: [column('contractualCode', ['Ref'], 0.6, 0.7), column('contractualName', ['Site'], 0.7, 0.9)],
      },
    };
    openRouter.learning = misfit;
    try {
      const parsed = (await (await submit(contract, PREMISES_TENDER)).json()) as { jobId: string };
      await runJob(parsed.jobId);
      const learn = (await (await rerun(parsed.jobId, 'learn')).json()) as { jobId: string };
      await runJob(learn.jobId);
      const [draft] = (await job(learn.jobId)).result!.draftTemplates;
      expect(await stored(draft.templateId)).toMatchObject({ status: 'draft' });
      expect((await keywords()).filter((k) => ['Ref', 'Site'].includes(k.text))).toEqual([]);
    } finally {
      openRouter.learning = PREMISES_LEARNED;
    }
  });

  it('reads a schedule that is not a table only on a Direct re-run', async () => {
    const contract = await createContract('DIRECT');
    openRouter.learning = { kind: 'non_table', reason: 'A list without columns', template: null, warnings: [] };
    try {
      const parsed = (await (await submit(contract, PREMISES_TENDER)).json()) as { jobId: string };
      await runJob(parsed.jobId);
      // Nothing was classified yet, so there is nothing to read directly.
      expect((await rerun(parsed.jobId, 'direct')).status).toBe(400);
      const learn = (await (await rerun(parsed.jobId, 'learn')).json()) as { jobId: string };
      await runJob(learn.jobId);
      expect((await job(learn.jobId)).result).toMatchObject({ status: 'action_required', nonTablePages: [1] });

      const direct = (await (await rerun(learn.jobId, 'direct')).json()) as { jobId: string };
      await runJob(direct.jobId);
      expect((await job(direct.jobId)).result).toMatchObject({ locationCount: 1 });
      expect(openRouter.calls).toEqual(['tender-schema-learning:qwen/vl', 'tender-direct-extraction:qwen/vl']);
    } finally {
      openRouter.learning = PREMISES_LEARNED;
    }
  });

  it('learns on an upload with auto extract, after checking the models; uploads are free otherwise', async () => {
    const contract = await createContract('AUTO');
    const free = (await (await submit(contract, PREMISES_TENDER)).json()) as { jobId: string };
    expect(await job(free.jobId)).toMatchObject({ models: { extraction: null }, config: { autoExtract: false } });

    expect((await setModels({ discoveryModel: null, extractionModel: null })).status).toBe(200);
    try {
      expect((await submit(contract, PREMISES_TENDER, 'parse', true)).status).toBe(400);
    } finally {
      await setModels({ discoveryModel: 'deepseek/chat', extractionModel: 'qwen/vl' });
    }
    const { jobId } = (await (await submit(contract, PREMISES_TENDER, 'parse', true)).json()) as { jobId: string };
    await runJob(jobId);
    expect(await job(jobId)).toMatchObject({ action: 'parse', models: { extraction: 'qwen/vl' } });
    expect((await job(jobId)).result).toMatchObject({ locationCount: 2, requests: 1 });

    // A re-run of an auto-extract upload parses for free.
    const rerunJob = (await (await rerun(jobId, 'parse')).json()) as { jobId: string };
    expect(await job(rerunJob.jobId)).toMatchObject({ models: { extraction: null }, config: { autoExtract: false } });
  });

  it("discovers a job's pages with the current keywords and parses chosen pages", async () => {
    const contract = await createContract('PAGES');
    const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
    await runJob(jobId);
    const pages = (await (await send('GET', `/jobs/${jobId}/pages`)).json()) as {
      indexedPages: number;
      pages: { page: number; selected: boolean; reason: string }[];
    };
    expect(pages.indexedPages).toBe(2);
    expect(pages.pages).toMatchObject([
      { page: 1, selected: true, reason: 'Matched discovery keywords' },
      { page: 2, selected: true, reason: 'Continuation with compatible item column' },
    ]);

    const chosen = (await (await rerun(jobId, 'parse', { pages: [1] })).json()) as { jobId: string };
    await runJob(chosen.jobId);
    expect((await job(chosen.jobId)).result).toMatchObject({ selectedPages: [1], locationCount: 3 });
  });

  it('adds and removes keywords; a removed keyword stays removed when a model learns it again', async () => {
    const venue = { text: 'Name of Venue', column: 'contractualName' };
    const site = { text: 'Site name', column: 'contractualName' };
    expect(await keywords()).toContainEqual({ ...venue, source: 'default' });
    try {
      expect((await send('POST', '/keywords', site)).status).toBe(200);
      expect((await send('POST', '/keywords', { ...site, text: ' site  NAME ' })).status).toBe(200);
      expect((await keywords()).filter((k) => k.text.toLowerCase() === 'site name')).toEqual([
        { ...site, source: 'user' },
      ]);
      expect((await send('POST', '/keywords', { text: '', column: 'contractualName' })).status).toBe(400);

      // Without the venue-name keyword the health tender is not read.
      expect((await send('POST', '/keywords/remove', venue)).status).toBe(200);
      expect(await keywords()).not.toContainEqual({ ...venue, source: 'default' });
      const contract = await createContract('KEYWORDS');
      const { jobId } = (await (await submit(contract, HEALTH_VENUE_TENDER)).json()) as { jobId: string };
      await runJob(jobId);
      expect((await job(jobId)).result).toMatchObject({ locationCount: 0 });

      const service = await container.resolve(TenderKeywordService);
      await service.addLearned(
        TableTemplateBody.parse({
          ...PREMISES_LEARNED.template,
          columns: [
            column('contractualCode', ['No.'], 0.05, 0.19),
            column('contractualName', ['Name of Venue'], 0.2, 0.5),
          ],
        }),
      );
      expect(await keywords()).not.toContainEqual(expect.objectContaining({ text: 'Name of Venue' }));
    } finally {
      await send('POST', '/keywords', venue);
      await send('POST', '/keywords/remove', site);
    }
    expect(await keywords()).toContainEqual({ ...venue, source: 'default' });
  });
});
