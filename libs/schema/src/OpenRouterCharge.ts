import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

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
