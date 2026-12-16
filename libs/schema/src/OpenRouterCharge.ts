import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { JsonValue } from './Json';

/**
 * One paid OpenRouter request. Its upper-bound cost is reserved before the request and settled with the provider's
 * reported cost afterwards; `cost_unverified` means the provider reported no cost, so the reservation stays counted.
 */
export const OpenRouterCharge = z.object({
  _id: objectId(),
  /** SHA-256 of the API key, so charges are counted per key without storing it. */
  keyId: z.string(),
  reserved: z.number().nonnegative(),
  actual: z.number().nonnegative().nullable(),
  status: z.enum(['reserved', 'settled', 'cost_unverified']),
  model: z.string(),
  stage: z.string(),
  generationId: z.string().nullable(),
  maxOutputTokens: z.number().int().positive(),
  reasoningEffort: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type OpenRouterCharge = z.infer<typeof OpenRouterCharge>;

/** Written inside each reservation's transaction, so concurrent reservations for one key run one at a time. */
export const OpenRouterBudgetLock = z.object({
  _id: z.string().describe('The key ID'),
  reservations: z.number().int().nonnegative(),
});
export type OpenRouterBudgetLock = z.infer<typeof OpenRouterBudgetLock>;

/**
 * A model answer kept so the same request is never paid for twice. The ID is a SHA-256 of the model, stage, caller's
 * cache key, instructions, prompt and images; the answer is parsed again with the caller's schema when reused.
 */
export const OpenRouterResponse = z.object({
  _id: z.string().regex(/^[0-9a-f]{64}$/),
  model: z.string(),
  stage: z.string(),
  output: JsonValue,
  raw: JsonValue,
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type OpenRouterResponse = z.infer<typeof OpenRouterResponse>;
