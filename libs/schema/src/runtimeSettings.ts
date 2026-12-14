import { z } from 'zod';

/** Runtime settings start empty; add named settings here as the application defines them. */
export const RuntimeSettings = z.strictObject({
  /** OpenRouter model for FS251 vision extraction; vision jobs are refused until one is chosen. */
  fs251VisionModel: z.string().trim().min(1).max(200).nullish(),
});
export type RuntimeSettings = z.infer<typeof RuntimeSettings>;

/** One document per database. The record is empty until settings are first written. */
export const RuntimeSettingsDoc = z.object({
  _id: z.literal('runtime'),
  settings: RuntimeSettings,
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type RuntimeSettingsDoc = z.infer<typeof RuntimeSettingsDoc>;
