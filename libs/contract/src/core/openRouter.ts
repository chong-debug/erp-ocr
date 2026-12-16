import { z } from 'zod';

/** The OpenRouter key's funds in US dollars, as the spending check sees them. */
export const OpenRouterBudget = z.object({
  status: z.enum(['not_configured', 'ready', 'unavailable']),
  /** What may still be reserved; null when the key has no limit. */
  remaining: z.number().nullable(),
  limit: z.number().nullable(),
  /** When the key's limit resets, as OpenRouter reports it, such as `monthly`; null when it never resets. */
  limitReset: z.string().nullable(),
  /** Settled costs, plus reservations whose cost is not settled. */
  committed: z.number(),
  /** Costs settled with the provider's reported cost. */
  settled: z.number(),
  pending: z.number(),
  error: z.string().nullable(),
});
export type OpenRouterBudget = z.infer<typeof OpenRouterBudget>;

/** A model that may be chosen, with its prices in US dollars per million tokens. */
export const OpenRouterModelOption = z.object({
  id: z.string(),
  name: z.string(),
  promptPrice: z.number().nullable(),
  completionPrice: z.number().nullable(),
});
export type OpenRouterModelOption = z.infer<typeof OpenRouterModelOption>;
