import { z } from 'zod';

import { AlsBestMatch } from './Als';

/** Single row from tender OCR job result (`result.data`): saferp's fields, plus the optional cells erp-ocr reads. */
export const TenderResultDataItem = z.object({
  alsBestMatch: AlsBestMatch.nullable(),
  category: z.string().nullable(),
  coordinates: z.tuple([z.number(), z.number()]).nullable(),
  department: z.string().nullable(),
  district: z.string().nullable(),
  geoAddress: z.string().nullable(),
  geoScore: z.number().nullish(),
  itemNumber: z.coerce.string().nullish(),
  nameOfVenue: z.string(),
  region: z.string(),
  sourcePage: z.string(),
  structureNumber: z.string().nullable(),
  // erp-ocr additions, all optional so saferp rows still parse.
  /** How the row was read, such as `table-schema:health-venue@1`. */
  method: z.string().nullish(),
  /** The printed address, Recipients, CC and team cells, as read; absent when the tender prints none. */
  address: z.string().nullish(),
  mailTo: z.string().nullish(),
  mailCc: z.string().nullish(),
  defaultInspectionTeam: z.string().nullish(),
  defaultEmergencyCallTeam: z.string().nullish(),
  /** The source text a model quoted for the row; null for rows parsed by a template. */
  evidenceQuote: z.string().nullish(),
});

export type TenderResultDataItem = z.infer<typeof TenderResultDataItem>;
