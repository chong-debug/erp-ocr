import { container } from '@jig-software/mini-di';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { OpenRouterService } from '../../src/fs251/openRouter';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
let openRouter: OpenRouterService;

/** One image model at $1 per million tokens both ways, a 1,000-token window and $0.01 per image. */
const MODEL = {
  id: 'qwen/vl',
  name: 'Qwen VL',
  context_length: 1000,
  architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
  supported_parameters: ['structured_outputs', 'response_format'],
  pricing: { prompt: '0.000001', completion: '0.000001', image: '0.01' },
};
/** Context, the 1,000-token output cap and one image. */
const BOUND = 1000 * 0.000001 + 1000 * 0.000001 + 0.01;

interface Provider {
  remaining: number | null;
  cost: number | undefined;
  completions: number;
}
const provider: Provider = { remaining: 1, cost: 0.004, completions: 0 };

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/** The OpenRouter endpoints the service calls, answered from `provider`. */
async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith('/models')) return reply({ data: [MODEL, { id: 'other/text', context_length: 1, pricing: {} }] });
  if (url.endsWith('/key')) {
    return reply({ data: { limit: 10, limit_remaining: provider.remaining, limit_reset: 'monthly' } });
  }
  if (url.includes('/generation')) return reply({ data: { total_cost: 0.003 } });
  if (url.endsWith('/chat/completions')) {
    provider.completions++;
    return reply({
      id: `gen-${provider.completions}`,
      model: MODEL.id,
      created: 0,
      choices: [{ index: 0, message: { role: 'assistant', content: '{"answer":"ok"}' }, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
        ...(provider.cost !== undefined && { cost: provider.cost }),
      },
    });
  }
  return new Response('not found', { status: 404 });
}

const call = () =>
  openRouter.structuredCall({
    stage: 'vision-address',
    modelId: MODEL.id,
    schema: z.object({ answer: z.string() }),
    system: 'Answer.',
    prompt: 'Read this.',
    images: [Buffer.from('png')],
  });

const charges = () =>
  api.db
    .collection('openRouterCharges')
    .find({}, { sort: { createdAt: 1 } })
    .toArray();

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  api = await prepareTestApi({
    openRouter: {
      apiKey: 'test-key',
      allowedFamilies: ['qwen'],
      maxOutputTokens: 1000,
      reasoningEffort: 'low',
    },
  });
  await api.start();
  openRouter = await container.resolve(OpenRouterService);
});

afterEach(async () => {
  await api.db.collection('openRouterCharges').deleteMany({});
  await api.db.collection('openRouterResponses').deleteMany({});
  Object.assign(provider, { remaining: 1, cost: 0.004 });
});

afterAll(async () => {
  await api?.close();
  vi.unstubAllGlobals();
});

describe('OpenRouter spending ledger', () => {
  it('lists only allowed, compatible models and refuses others before any request', async () => {
    expect((await openRouter.visionModels()).map((m) => m.id)).toEqual(['qwen/vl']);
    await expect(openRouter.visionModel('other/text')).rejects.toThrow('outside the allowed model families');
    expect(provider.completions).toBe(0);
  });

  it('reserves the upper bound, then settles at the reported cost', async () => {
    const result = await call();
    expect(result).toMatchObject({ output: { answer: 'ok' }, raw: { id: 'gen-1' } });
    const [charge] = await charges();
    expect(charge).toMatchObject({ status: 'settled', actual: 0.004, generationId: 'gen-1', model: 'qwen/vl' });
    expect(charge!.reserved).toBeCloseTo(BOUND);
    expect(await openRouter.budget()).toMatchObject({ status: 'ready', remaining: 1, committed: 0.004, pending: 0 });
  });

  it('asks for the cost by generation when the response has none', async () => {
    provider.cost = undefined;
    await call();
    expect((await charges())[0]).toMatchObject({ status: 'settled', actual: 0.003 });
  });

  it('refuses a request the remaining funds cannot cover, counting unsettled reservations', async () => {
    provider.remaining = BOUND / 2;
    const before = provider.completions;
    await expect(call()).rejects.toThrow('cannot cover the conservative request bound');
    expect(provider.completions).toBe(before);
    expect(await charges()).toEqual([]);

    provider.remaining = BOUND * 1.5;
    await api.db.collection('openRouterCharges').insertOne({
      keyId: 'other-key',
      reserved: 100,
      actual: null,
      status: 'reserved',
    });
    await call();
    expect(provider.completions).toBe(before + 1);
  });

  it('reuses a cached answer to the same request without paying again', async () => {
    const cachedCall = (prompt: string) =>
      openRouter.structuredCall({
        stage: 'tender-direct-extraction',
        modelId: MODEL.id,
        schema: z.object({ answer: z.string() }),
        system: 'Answer.',
        prompt,
        images: [],
        cacheKey: 'tender:1',
      });
    // Without an image the bound is $0.002, so the provider reports less.
    provider.cost = 0.001;
    const before = provider.completions;
    expect(await cachedCall('Read this.')).toMatchObject({ output: { answer: 'ok' }, cached: false });
    expect(await cachedCall('Read this.')).toMatchObject({ output: { answer: 'ok' }, cached: true });
    expect(provider.completions).toBe(before + 1);
    expect(await charges()).toHaveLength(1);
    // A different prompt is a different request.
    expect(await cachedCall('Read that.')).toMatchObject({ cached: false });
    expect(provider.completions).toBe(before + 2);
  });

  it('reports the settled cost and when the limit resets', async () => {
    await call();
    expect(await openRouter.budget()).toMatchObject({ settled: 0.004, limitReset: 'monthly' });
  });

  it('stops after a charge exceeds its reservation', async () => {
    provider.cost = 1;
    await expect(call()).rejects.toThrow('exceeded the reserved upper bound');
    await expect(call()).rejects.toThrow('exceeded its reservation');
  });
});
