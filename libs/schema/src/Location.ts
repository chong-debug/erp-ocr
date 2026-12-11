import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp `Geometry`: a GeoJSON point. */
export const Geometry = z.object({
  type: z.literal('Point'),
  coordinates: z.array(z.number()).describe('Longitude and latitude in [longitude, latitude] format'),
});
export type Geometry = z.infer<typeof Geometry>;

/** saferp `Address`: English and Chinese lines 1–3. */
export const Address = z.object({
  address1: z.string(),
  address2: z.string().nullish(),
  address3: z.string().nullish(),
  chiAddress1: z.string(),
  chiAddress2: z.string().nullish(),
  chiAddress3: z.string().nullish(),
});
export type Address = z.infer<typeof Address>;

export const EMPTY_ADDRESS: Address = { address1: '', chiAddress1: '' };

/**
 * Address of a record stored before addresses existed. Tender extraction reads no address, so records start with
 * empty lines; the default keeps those older records readable.
 */
export const StoredAddress = Address.default(EMPTY_ADDRESS);

export const LocationType = z.enum([
  'FE',
  'FS System',
  'E-Light / Exit Sign',
  'Emergency Generator',
  'FM200 System',
  'FE only',
  'Central Battery System',
  'Street Fire Hydrant System',
  'VAC Dry Contact',
  'Dry Contact',
  'VAC CS',
  'Novec 1230 System',
  'Fixed Foam System',
  'Emergency Generator No.1,2,3,4',
]);
export type LocationType = z.infer<typeof LocationType>;

export const InspectionFrequency = z.enum(['Quarterly', 'Annually']);
export type InspectionFrequency = z.infer<typeof InspectionFrequency>;

/** saferp `OpeningPeriod`: a weekly opening window, in minutes after midnight. */
export const OpeningPeriod = z
  .object({
    dayOfWeek: z.number().int().min(1).max(7).describe('1 is Monday, 7 is Sunday'),
    from: z.number().int().min(0).max(1440),
    to: z.number().int().min(0).max(1440),
  })
  .refine((period) => period.from < period.to, { message: 'An opening period must end after it starts.' });
export type OpeningPeriod = z.infer<typeof OpeningPeriod>;

/**
 * A subset of saferp `Location`, a site under a contractual location. It belongs to its contractual location through
 * the contract and `contractualCode`, as in saferp. Service requests, certificates, report copies, contacts and teams
 * stay in the ERP. `organization` is free text here; saferp links an organization record.
 */
export const Location = z.object({
  _id: objectId(),
  contract: objectId(),
  name: z.string().nullable(),
  type: LocationType.nullable(),
  contractualName: z.string().nullish(),
  contractualCode: z.string().nullish(),
  organization: z.string().nullish(),
  division: z.string().nullish(),
  region: z.string().nullish(),
  address: Address,
  geometry: Geometry.nullish(),
  inspectionFrequency: InspectionFrequency.nullish(),
  normalOpeningPeriods: z.array(OpeningPeriod).default([]),
  remarks: z.string(),
  fs251DeadlineAt: z.date().nullish(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Location = z.infer<typeof Location>;
