import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { Geometry, StoredAddress } from './Location';
import { TenderResultDataItem } from './tenderResultDataItem';

/** saferp `DraftContractualLocation` without groups, teams and the ALS address match. */
export const DraftContractualLocation = z.object({
  _id: objectId(),
  contractNumber: z.string(),
  contract: objectId(),
  contractualCode: z.string().nullish(),
  contractualName: z.string(),
  department: z.string().nullish(),
  region: z.string(),
  district: z.string().nullish(),
  category: z.string().nullish(),
  /** Email addresses from the tender's Recipients and CC columns. */
  mailTo: z.array(z.email()).default([]),
  mailCc: z.array(z.email()).default([]),
  defaultInspectionTeam: z.string().nullish(),
  defaultEmergencyCallTeam: z.string().nullish(),
  /** From the tender's address column, or entered during review. */
  address: StoredAddress,
  geoAddress: z.string().nullish(),
  /** Set by geocoding, which is not ported; read-only. */
  geoScore: z.number().nullish(),
  geometry: Geometry.nullish(),
  /** Original parsed row; used to re-run normalization or audit. */
  rawData: TenderResultDataItem,
  sourcePage: z.string(),
  sourceFile: objectId().describe('UserFile the row was read from'),
  ocrJobId: z.string(),
  warnings: z.array(z.string()),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type DraftContractualLocation = z.infer<typeof DraftContractualLocation>;
