import { z } from 'zod';

/** One parsed tender table row; saferp `TenderResultDataItem` without the geocoding and ALS fields. */
export const TenderResultDataItem = z.object({
  category: z.string().nullable(),
  department: z.string().nullable(),
  district: z.string().nullable(),
  itemNumber: z.coerce.string().nullish(),
  /** How the row was read, such as `table-schema:health-venue@1`. */
  method: z.string(),
  nameOfVenue: z.string(),
  region: z.string(),
  sourcePage: z.string(),
  structureNumber: z.string().nullable(),
  /** The source text a model quoted for the row; null for rows parsed by a template. */
  evidenceQuote: z.string().nullish(),
});

export type TenderResultDataItem = z.infer<typeof TenderResultDataItem>;
