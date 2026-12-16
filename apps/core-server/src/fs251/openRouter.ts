import { createHash } from 'node:crypto';

import {
  OpenRouterBudgetLockRepository,
  OpenRouterChargeRepository,
  OpenRouterResponseRepository,
} from '@erp-ocr/db/core';
import { JsonValue } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { generateText, Output } from 'ai';
import { ObjectId } from 'bson';
import type { MongoClient } from 'mongodb';
import { z } from 'zod';

import { AppConfig, type ReasoningEffort } from '../config';

const API = 'https://openrouter.ai/api/v1';
const CATALOG_TTL_MS = 5 * 60_000;
const METADATA_TIMEOUT_MS = 20_000;
const GENERATION_TIMEOUT_MS = 180_000;

/** The parts of an OpenRouter catalog entry the checks read. */
const ModelInfo = z.object({
  id: z.string(),
  name: z.string().optional(),
  context_length: z.number(),
  reasoning: z
    .object({ supported_efforts: z.array(z.string()).nullish(), mandatory: z.boolean().optional() })
    .nullish(),
  endpoints: z.array(z.string()).optional(),
  architecture: z
    .object({
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
    })
    .optional(),
  supported_parameters: z.array(z.string()).optional(),
  pricing: z.record(z.string(), z.string()),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

const dollars = z.number().finite().nonnegative();
const KeyInfo = z.object({
  limit: dollars.nullable(),
  limit_reset: z.string().nullish(),
  limit_remaining: dollars.nullable(),
  effective_budget: z.object({ limit_usd: dollars.nullable(), remaining_usd: dollars.nullable() }).nullish(),
});
type KeyInfo = z.infer<typeof KeyInfo>;

/** Spending as the budget check sees it, in US dollars. */
export interface BudgetSummary {
  status: 'not_configured' | 'ready' | 'unavailable';
  /** What may still be reserved: the provider's remaining funds less unsettled reservations; null without a limit. */
  remaining: number | null;
  limit: number | null;
  /** When the limit resets, such as `monthly`; null when it never resets or is unknown. */
  limitReset: string | null;
  /** Settled costs, plus reservations whose cost is not settled. */
  committed: number;
  /** Costs settled with the provider's reported cost. */
  settled: number;
  pending: number;
  error: string | null;
}

export class OpenRouterError extends Error {}

/** A model that can read images and answer with structured output, at a known price. */
export function modelCompatible(model: ModelInfo, needsImages: boolean): boolean {
  const inputs = model.architecture?.input_modalities ?? [];
  return (
    !/:batch$/i.test(model.id) &&
    !/\(batch\)/i.test(model.name ?? '') &&
    (!model.endpoints || model.endpoints.includes('/api/v1/chat/completions')) &&
    inputs.includes('text') &&
    (!needsImages || inputs.includes('image')) &&
    (!model.architecture?.output_modalities || model.architecture.output_modalities.includes('text')) &&
    !!model.supported_parameters?.some((p) => p === 'structured_outputs' || p === 'response_format') &&
    Number.isSafeInteger(model.context_length) &&
    model.context_length > 0 &&
    ['prompt', 'completion'].every((k) => {
      const price = model.pricing[k];
      return price !== undefined && price !== '' && Number.isFinite(Number(price)) && Number(price) >= 0;
    })
  );
}

function price(value: string | undefined, name: string): number {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n) || n < 0) {
    throw new OpenRouterError(`Cannot establish model ${name} pricing. No paid request was made.`);
  }
  return n;
}

/**
 * The most a request can cost: a full context window of input, the output cap, the request fee and the images. The
 * routing price caps returned with it reject dearer endpoints, including higher-priced context tiers.
 */
export function requestBound(model: ModelInfo, maxOutputTokens: number, imageCount: number) {
  if (!Number.isSafeInteger(model.context_length) || model.context_length <= 0) {
    throw new OpenRouterError('Model context limit is unknown.');
  }
  const prompt = price(model.pricing.prompt, 'input');
  const completion = price(model.pricing.completion, 'output');
  const request = price(model.pricing.request ?? '0', 'request');
  const image = price(model.pricing.image ?? '0', 'image');
  return {
    amount: Math.max(
      0.000001,
      model.context_length * prompt + maxOutputTokens * completion + request + imageCount * image,
    ),
    prices: { prompt: prompt * 1e6, completion: completion * 1e6, request, image },
  };
}

/**
 * The effort to send: null leaves the model's default, for efforts the model does not list. `none` switches optional
 * reasoning off even on a model that lists no efforts: such a model reasons by default, which multiplies a request's
 * time and output tokens.
 */
export function resolveReasoningEffort(model: ModelInfo, requested: ReasoningEffort): ReasoningEffort | null {
  if (requested === 'none') return model.reasoning && !model.reasoning.mandatory ? 'none' : null;
  const supported = model.reasoning?.supported_efforts;
  if (supported === null || (Array.isArray(supported) && supported.includes(requested))) return requested;
  return null;
}

/** Check the key information is complete and consistent before trusting it with money. */
export function parseKeyBudget(raw: JsonValue): KeyInfo {
  const parsed = KeyInfo.safeParse(raw);
  if (!parsed.success) {
    throw new OpenRouterError(
      'OpenRouter returned incomplete or invalid key budget information. No paid request was made.',
    );
  }
  const info = parsed.data;
  if (info.limit !== null && info.limit_remaining === null) {
    throw new OpenRouterError(
      'OpenRouter did not report remaining funds for this limited key. No paid request was made.',
    );
  }
  if (info.limit !== null && info.limit_remaining !== null && info.limit_remaining > info.limit) {
    throw new OpenRouterError('OpenRouter returned inconsistent key budget information. No paid request was made.');
  }
  const effective = info.effective_budget;
  if (effective?.limit_usd != null && effective.remaining_usd === null) {
    throw new OpenRouterError('OpenRouter did not report the remaining effective budget. No paid request was made.');
  }
  if (
    effective?.limit_usd != null &&
    effective.remaining_usd != null &&
    effective.remaining_usd > effective.limit_usd
  ) {
    throw new OpenRouterError(
      'OpenRouter returned inconsistent effective budget information. No paid request was made.',
    );
  }
  return info;
}

/** The lower of the key's remaining funds and its effective budget; null when neither is limited. */
function providerRemaining(info: KeyInfo): number | null {
  const limits = [info.limit_remaining, info.effective_budget?.remaining_usd].filter(
    (n): n is number => typeof n === 'number',
  );
  return limits.length ? Math.min(...limits) : null;
}

/** A structured request to a model. */
export interface StructuredRequest<T> {
  stage: string;
  modelId: string;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  /** PNG page images; a request with images needs a model that reads them. */
  images: readonly Buffer[];
  /**
   * Reuse an earlier answer to the same request instead of paying again. The key names the caller's input, such as a
   * file hash and pages; the cache entry also covers the model, stage, instructions, prompt and images.
   */
  cacheKey?: string;
  signal?: AbortSignal;
}

/** Prices in US dollars per million tokens, for display; null when the catalog lists none. */
export function modelPrices(model: ModelInfo): { promptPrice: number | null; completionPrice: number | null } {
  const perMillion = (value: string | undefined) => {
    const n = Number(value);
    // Rounded to a millionth of a dollar, which also removes floating-point noise such as 0.19999999999999998.
    return value === undefined || value === '' || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 1e12) / 1e6;
  };
  return { promptPrice: perMillion(model.pricing.prompt), completionPrice: perMillion(model.pricing.completion) };
}

/** The cache entry of a request: everything that decides the answer, hashed. */
export function responseCacheId(request: StructuredRequest<unknown>): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([request.modelId, request.stage, request.cacheKey ?? '', request.system, request.prompt]));
  for (const image of request.images) hash.update(createHash('sha256').update(image).digest());
  return hash.digest('hex');
}

/**
 * Paid OpenRouter requests with a spending ledger, ported from the SAIF OCR PoC. Before each request the key's
 * remaining funds are read and the request's upper-bound cost is reserved in `openRouterCharges`; afterwards the
 * provider's reported cost settles it. No request is made unless the remaining funds, less every unsettled
 * reservation, cover the bound. Models are limited to the configured families.
 */
export class OpenRouterService {
  @Inject() declare private appConfig: AppConfig;
  @Inject() declare private openRouterChargeRepository: OpenRouterChargeRepository;
  @Inject() declare private openRouterBudgetLockRepository: OpenRouterBudgetLockRepository;
  @Inject() declare private openRouterResponseRepository: OpenRouterResponseRepository;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;
  private catalog?: { models: ModelInfo[]; at: number };

  get configured(): boolean {
    return !!this.appConfig.openRouter.apiKey;
  }

  private get keyId(): string | null {
    const { apiKey } = this.appConfig.openRouter;
    return apiKey ? createHash('sha256').update(apiKey).digest('hex') : null;
  }

  assertAllowedModel(id: string): void {
    const families = this.appConfig.openRouter.allowedFamilies;
    if (!/^[a-z0-9_-]+\/[^\s/]+$/i.test(id) || !families.includes(id.split('/')[0]!.toLowerCase())) {
      throw new OpenRouterError('The model is outside the allowed model families. No paid request was made.');
    }
    if (/:batch$/i.test(id)) {
      throw new OpenRouterError(
        'Batch models are not supported by this synchronous workflow. No paid request was made.',
      );
    }
  }

  get allowedFamilies(): readonly string[] {
    return this.appConfig.openRouter.allowedFamilies;
  }

  /** Image-capable models of the allowed families, from a catalog cached for five minutes. */
  visionModels(): Promise<ModelInfo[]> {
    return this.models(true);
  }

  /**
   * Models of the allowed families with structured output and known prices, from a catalog cached for five minutes;
   * `refresh` reads the catalog again.
   */
  async models(needsImages: boolean, refresh = false): Promise<ModelInfo[]> {
    if (refresh || !this.catalog || Date.now() - this.catalog.at > CATALOG_TTL_MS) {
      const response = await fetch(`${API}/models`, { signal: AbortSignal.timeout(METADATA_TIMEOUT_MS) });
      if (!response.ok) {
        throw new OpenRouterError(`OpenRouter model list unavailable (${response.status}). No paid request was made.`);
      }
      const body = z.object({ data: z.array(JsonValue) }).safeParse(await response.json());
      if (!body.success) throw new OpenRouterError('OpenRouter returned an invalid model list.');
      const models = body.data.data.flatMap((entry) => {
        const model = ModelInfo.safeParse(entry);
        return model.success ? [model.data] : [];
      });
      this.catalog = { models, at: Date.now() };
    }
    const families = this.appConfig.openRouter.allowedFamilies;
    return this.catalog.models
      .filter((m) => families.includes(m.id.split('/')[0]!.toLowerCase()) && modelCompatible(m, needsImages))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /** The listed vision model, or an error that says no paid request was made. */
  visionModel(id: string): Promise<ModelInfo> {
    return this.model(id, true);
  }

  /** The listed model, or an error that says no paid request was made. */
  async model(id: string, needsImages: boolean): Promise<ModelInfo> {
    this.assertAllowedModel(id);
    const model = (await this.models(needsImages)).find((m) => m.id === id);
    if (!model) {
      throw new OpenRouterError(
        needsImages
          ? `The model ${id} is unavailable or does not support images and structured output. Choose another model. No paid request was made.`
          : `The model ${id} is unavailable or does not support structured output. Choose another model. No paid request was made.`,
      );
    }
    return model;
  }

  private async keyInfo(): Promise<KeyInfo> {
    const response = await fetch(`${API}/key`, {
      headers: { Authorization: `Bearer ${this.appConfig.openRouter.apiKey}` },
      signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
    });
    if (!response.ok) throw new OpenRouterError(`OpenRouter key budget lookup failed (${response.status}).`);
    const body = z.object({ data: JsonValue }).safeParse(await response.json());
    // A missing body fails the budget checks like an incomplete one.
    return parseKeyBudget(body.success ? body.data.data : null);
  }

  /** Settled costs and unsettled reservations of this key. */
  private async ledger(keyId: string) {
    const charges = await this.openRouterChargeRepository.find({ keyId });
    let settled = 0;
    let pending = 0;
    for (const charge of charges) {
      if (charge.actual !== null) settled += charge.actual;
      else pending += charge.reserved;
    }
    return { committed: settled + pending, settled, pending };
  }

  /** The key's funds now, for display; a failed lookup is reported, not thrown. */
  async budget(): Promise<BudgetSummary> {
    const keyId = this.keyId;
    if (!keyId) {
      return {
        status: 'not_configured',
        remaining: null,
        limit: null,
        limitReset: null,
        committed: 0,
        settled: 0,
        pending: 0,
        error: null,
      };
    }
    const { committed, settled, pending } = await this.ledger(keyId);
    try {
      const info = await this.keyInfo();
      const funds = providerRemaining(info);
      return {
        status: 'ready',
        remaining: funds === null ? null : Math.max(0, funds - pending),
        limit: info.effective_budget?.limit_usd ?? info.limit,
        limitReset: info.limit_reset ?? null,
        committed,
        settled,
        pending,
        error: null,
      };
    } catch (error) {
      const message =
        error instanceof OpenRouterError ? error.message : 'OpenRouter key budget lookup unavailable. Try again later.';
      return {
        status: 'unavailable',
        remaining: 0,
        limit: null,
        limitReset: null,
        committed,
        settled,
        pending,
        error: message,
      };
    }
  }

  /**
   * Reserve `amount` against funds read just before. The lock document makes reservations for one key take turns, so
   * two workers cannot both spend the same remainder; provider funds already include every settled charge.
   */
  private async reserve(
    keyId: string,
    amount: number,
    detail: { model: string; stage: string; maxOutputTokens: number; reasoningEffort: string | null },
  ): Promise<ObjectId> {
    const info = await this.keyInfo();
    const funds = providerRemaining(info);
    if (funds === 0) throw new OpenRouterError('OpenRouter key budget exhausted or fully reserved.');
    const _id = new ObjectId();
    await this.client.withSession((session) =>
      session.withTransaction(async () => {
        await this.openRouterBudgetLockRepository.updateOne(
          { _id: keyId },
          { $inc: { reservations: 1 } },
          { upsert: true, session },
        );
        const overrun = await this.openRouterChargeRepository.findOne(
          { keyId, $expr: { $gt: ['$actual', { $add: ['$reserved', 0.00000001] }] } },
          { session, projection: { _id: 1 } },
        );
        if (overrun) {
          throw new OpenRouterError(
            'A charge exceeded its reservation. Review the OpenRouter ledger before further paid calls.',
          );
        }
        const unsettled = await this.openRouterChargeRepository.find({ keyId, actual: null }, { session });
        const pending = unsettled.reduce((sum, charge) => sum + charge.reserved, 0);
        if (funds !== null && funds - pending < amount) {
          throw new OpenRouterError('Remaining API key budget cannot cover the conservative request bound.');
        }
        await this.openRouterChargeRepository.create(
          { _id, keyId, reserved: amount, actual: null, status: 'reserved', generationId: null, ...detail },
          { session },
        );
      }),
    );
    return _id;
  }

  /** Record the provider's cost, asking for it by generation ID when the response did not carry it. */
  private async settle(
    chargeId: ObjectId,
    generationId: string | null,
    reportedCost: number | undefined,
  ): Promise<void> {
    let cost = reportedCost ?? NaN;
    for (let attempt = 0; !Number.isFinite(cost) && generationId && attempt < 3; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      try {
        const response = await fetch(`${API}/generation?id=${encodeURIComponent(generationId)}`, {
          headers: { Authorization: `Bearer ${this.appConfig.openRouter.apiKey}` },
          signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
        });
        const total = response.ok
          ? z.object({ data: z.object({ total_cost: z.number() }) }).safeParse(await response.json())
          : undefined;
        if (total?.success) cost = total.data.data.total_cost;
      } catch {
        // Unsettled costs stay reserved, so a failed lookup errs on the side of spending less.
      }
    }
    const verified = Number.isFinite(cost) && cost >= 0;
    const charge = await this.openRouterChargeRepository.findOne({ _id: chargeId });
    if (!charge) return;
    await this.openRouterChargeRepository.persist({
      ...charge,
      actual: verified ? cost : null,
      status: verified ? 'settled' : 'cost_unverified',
      generationId,
    });
    if (verified && cost > charge.reserved + 1e-8) {
      throw new OpenRouterError(
        'Provider charge exceeded the reserved upper bound. Further requests stopped; review the OpenRouter ledger.',
      );
    }
  }

  /**
   * Make one paid structured request and return the parsed output with the provider's raw answer. The request may not
   * fall back to another provider and is capped at the reserved prices. With a `cacheKey`, an earlier answer to the
   * same request is returned instead, with no request or reservation; only answers that passed the schema are kept.
   */
  async structuredCall<T>(request: StructuredRequest<T>): Promise<{ output: T; raw: JsonValue; cached: boolean }> {
    const cacheId = request.cacheKey === undefined ? null : responseCacheId(request);
    if (cacheId) {
      const hit = await this.openRouterResponseRepository.findOne({ _id: cacheId });
      const output = hit && request.schema.safeParse(hit.output);
      if (hit && output?.success) return { output: output.data, raw: hit.raw, cached: true };
    }
    const { apiKey, maxOutputTokens, reasoningEffort: requestedEffort } = this.appConfig.openRouter;
    const keyId = this.keyId;
    if (!apiKey || !keyId) throw new OpenRouterError('Configure OPENROUTER_API_KEY for core-server first.');
    const model = await this.model(request.modelId, request.images.length > 0);
    const reasoningEffort = resolveReasoningEffort(model, requestedEffort);
    const bound = requestBound(model, maxOutputTokens, request.images.length);
    const chargeId = await this.reserve(keyId, bound.amount, {
      model: model.id,
      stage: request.stage,
      maxOutputTokens,
      reasoningEffort,
    });
    const captured: { raw?: JsonValue; id?: string; cost?: number; finishReason?: string } = {};
    const provider = createOpenRouter({
      apiKey,
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        // Capture billing metadata before output parsing, even if parsing fails.
        const body = await response.clone().text();
        let raw: JsonValue;
        try {
          raw = JsonValue.parse(JSON.parse(body));
        } catch {
          raw = { unparsedBody: body, httpStatus: response.status };
        }
        const parsed = z
          .object({
            id: z.string().optional(),
            // A cost that is not a number is ignored; the cost is then asked for by generation ID.
            usage: z
              .object({ cost: z.number().optional().catch(undefined) })
              .partial()
              .optional(),
            choices: z.array(z.object({ finish_reason: z.string().nullish() }).partial()).optional(),
          })
          .safeParse(raw);
        captured.raw = raw;
        if (parsed.success) {
          captured.id = parsed.data.id;
          captured.cost = parsed.data.usage?.cost;
          captured.finishReason = parsed.data.choices?.[0]?.finish_reason ?? undefined;
        }
        return response;
      },
    });
    const truncated = () =>
      new OpenRouterError(
        `Model output was truncated (finish_reason=length): model=${model.id}, maxOutputTokens=${maxOutputTokens}, reasoning effort ${reasoningEffort ?? 'model default'}. Reasoning and visible output share the completion cap; the extraction is incomplete.`,
      );
    let output: T | undefined;
    let failure: Error | undefined;
    try {
      const result = await generateText({
        model: provider(model.id, {
          ...(reasoningEffort !== null && {
            reasoning: { effort: reasoningEffort, ...(reasoningEffort === 'none' && { enabled: false }) },
          }),
          provider: { allow_fallbacks: false, require_parameters: true, max_price: bound.prices },
        }),
        maxOutputTokens,
        maxRetries: 0,
        temperature: 0,
        abortSignal: AbortSignal.any([
          AbortSignal.timeout(GENERATION_TIMEOUT_MS),
          ...(request.signal ? [request.signal] : []),
        ]),
        output: Output.object({ schema: request.schema }),
        system: request.system,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: request.prompt },
              ...request.images.map((data) => ({ type: 'file' as const, data, mediaType: 'image/png' })),
            ],
          },
        ],
      });
      if (result.finishReason === 'length') throw truncated();
      output = request.schema.parse(result.output);
    } catch (error) {
      failure =
        captured.finishReason === 'length'
          ? truncated()
          : error instanceof Error
            ? error
            : new OpenRouterError(`Model request failed: ${String(error)}`);
    }
    await this.settle(chargeId, captured.id ?? null, captured.cost);
    if (failure !== undefined || output === undefined) throw failure;
    const raw = captured.raw ?? null;
    if (cacheId) {
      const stored = JsonValue.safeParse(output);
      if (stored.success) {
        await this.openRouterResponseRepository.updateOne(
          { _id: cacheId },
          {
            $set: { model: model.id, stage: request.stage, output: stored.data, raw, updatedAt: new Date() },
            $setOnInsert: { createdAt: new Date() },
          },
          { upsert: true },
        );
      }
    }
    return { output, raw, cached: false };
  }
}
