import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { Geometry, Location, StoredAddress } from './Location';

/**
 * saferp `ContractualLocation` without groups and address history. Mail recipients are email addresses and default
 * teams are names here; saferp links contact and team records.
 */
export const ContractualLocation = z.object({
  _id: objectId(),
  contract: objectId(),
  contractualCode: z.string(),
  contractualName: z.string(),
  department: z.string().nullish(),
  address: StoredAddress,
  region: z.string(),
  geometry: Geometry.nullish(),
  mailTo: z.array(z.email()).default([]),
  mailCc: z.array(z.email()).default([]),
  defaultInspectionTeam: z.string().nullish(),
  defaultEmergencyCallTeam: z.string().nullish(),
  ocrJobId: z
    .string()
    .nullable()
    .describe('The tender job whose draft produced this location; null when added by hand'),
  sourcePage: z.string().nullable(),
  warnings: z.array(z.string()),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type ContractualLocation = z.infer<typeof ContractualLocation>;

/** saferp `ContractualLocationWithLocations`: a contractual location with the sites filed under its code. */
export const ContractualLocationWithLocations = z.object({
  contractualLocation: ContractualLocation,
  locationCount: z.number().int(),
  locations: z.array(Location),
});

export type ContractualLocationWithLocations = z.infer<typeof ContractualLocationWithLocations>;
