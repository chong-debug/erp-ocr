import { z } from 'zod';

/**
 * A value that JSON can represent; use it for provider answers kept as received, instead of `unknown`. The object and
 * array members are interfaces so that types which walk document fields (such as repository filters) stop here.
 */
export type JsonValue = string | number | boolean | null | JsonArray | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}
export interface JsonArray extends Array<JsonValue> {}

export const JsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(JsonValue), z.record(z.string(), JsonValue)]),
);
