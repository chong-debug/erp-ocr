import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { AlsBestMatch } from './Als';
import { Address, Geometry } from './Location';
import { TenderResultDataItem } from './TenderResultDataItem';

/**
 * saferp `DraftContractualLocation`, plus the optional source file and parser warnings. Recipients and teams are
 * contact and team IDs; the tender's printed emails and team names stay in `rawData`.
 */
export const DraftContractualLocation = z.object({
  _id: objectId(),
  groupId: z.string(),
  contractNumber: z.string(),
  contract: objectId().nullish(),
  serviceReport: objectId().nullish(),
  contractualCode: z.string().nullish(),
  contractualName: z.string(),
  department: z.string().nullish(),
  address: Address,
  /** saferp `AddressRecord`: earlier addresses, each with the date it was replaced. */
  addressRecord: z.array(
    z.object({ address: Address, deactivatedAt: z.date().describe('date when the record was deactivated') }),
  ),
  region: z.string(),
  district: z.string().nullish(),
  category: z.string().nullish(),
  geometry: Geometry.nullish(),
  geoAddress: z.string().nullish(),
  geoScore: z.number().nullish(),
  alsBestMatch: AlsBestMatch.nullable(),
  /** Original OCR row; used to re-run normalization or audit. */
  rawData: TenderResultDataItem,
  sourcePage: z.string(),
  ocrJobId: z.string().optional(),
  mailTo: z.array(objectId()).optional(),
  mailCc: z.array(objectId()).optional(),
  defaultEmergencyCallTeam: objectId().nullish(),
  defaultInspectionTeam: objectId().nullish(),
  // erp-ocr additions, all optional so saferp records still parse.
  sourceFile: objectId().nullish().describe('UserFile the row was read from'),
  warnings: z.array(z.string()).optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type DraftContractualLocation = z.infer<typeof DraftContractualLocation>;
