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

/** saferp `InspectionOpeningPeriod`: when a site can be inspected, with a note. */
export const InspectionOpeningPeriod = z.object({
  dayOfWeek: z.number().int().min(1).max(7),
  from: z.number().describe('Time in minutes from 00:00'),
  to: z.number().describe('Time in minutes from 00:00'),
  remarks: z.string().nullish(),
});
export type InspectionOpeningPeriod = z.infer<typeof InspectionOpeningPeriod>;

/** saferp `ClosingPeriod`: dates a site is closed. */
export const ClosingPeriod = z.object({ from: z.date(), to: z.date() });
export type ClosingPeriod = z.infer<typeof ClosingPeriod>;

/** saferp `AddressRecord`: an earlier address and when it was replaced. */
export const AddressRecord = z.object({
  address: Address,
  deactivatedAt: z.date().describe('date when the record was deactivated'),
});
export type AddressRecord = z.infer<typeof AddressRecord>;

/** The single group erp-ocr's records belong to, saferp's `groupId`, until groups are configured. */
export const DEFAULT_GROUP_ID = 'testGroupId';

/**
 * saferp `Location`, a site (sublocation) under a contractual location, field for field. It belongs to its contractual
 * location through the contract and `contractualCode`, as in saferp. The address lines are saferp's: 地點名稱
 * (`address1`, the building), 樓層 (`address2`, the floor) and 子位置 (`address3`, the room or store). Contacts,
 * teams and the organization are IDs of records erp-ocr does not have yet, so they stay null.
 */
export const Location = z.object({
  _id: objectId(),
  contract: objectId(),
  groupId: z.string(),
  name: z.string().nullable(),
  type: LocationType.nullable(),
  contractualName: z.string().nullish(),
  contractualCode: z.string().nullish(),
  description: z.string(),
  remarks: z.string(),
  organization: objectId().nullish(),
  division: z.string().nullish(),
  region: z.string().nullish(),
  address: Address,
  addressRecord: z.array(AddressRecord),
  geometry: Geometry.nullish(),
  inspectionFrequency: InspectionFrequency,
  inspectionSystemCode: z.array(z.number()),
  normalOpeningPeriods: z.array(OpeningPeriod).max(7),
  closingPeriods: z.array(ClosingPeriod),
  inspectionOpeningPeriods: z.array(InspectionOpeningPeriod),
  contacts: objectId().nullish().describe("Contact's ID"),
  defaultInspectionTeam: objectId().nullish().describe("Team's ID"),
  defaultEmergencyCallTeam: objectId().nullish().describe("Team's ID"),
  // saferp's `z.object({}).passthrough()`: properties a group adds to its sites.
  extraFields: z.looseObject({}),
  assignedAt: z.date().nullish(),
  fs251DeadlineAt: z.date().nullish(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Location = z.infer<typeof Location>;

/**
 * What a new site has before anything is known about it, as saferp's `mergeFs251WithContractualLocation` writes it:
 * the group, empty lists and text, no contacts, teams or organization, and annual inspection.
 */
export function newLocationDefaults(): Pick<
  Location,
  | 'groupId'
  | 'description'
  | 'organization'
  | 'addressRecord'
  | 'inspectionFrequency'
  | 'inspectionSystemCode'
  | 'normalOpeningPeriods'
  | 'closingPeriods'
  | 'inspectionOpeningPeriods'
  | 'contacts'
  | 'defaultInspectionTeam'
  | 'defaultEmergencyCallTeam'
  | 'extraFields'
  | 'assignedAt'
> {
  return {
    groupId: DEFAULT_GROUP_ID,
    description: '',
    organization: null,
    addressRecord: [],
    inspectionFrequency: 'Annually',
    inspectionSystemCode: [],
    normalOpeningPeriods: [],
    closingPeriods: [],
    inspectionOpeningPeriods: [],
    contacts: null,
    defaultInspectionTeam: null,
    defaultEmergencyCallTeam: null,
    extraFields: {},
    assignedAt: null,
  };
}

type MaybeTimestamps<Site> = Omit<Site, 'createdAt' | 'updatedAt'> & Partial<Pick<Location, 'createdAt' | 'updatedAt'>>;

/**
 * A site as saferp stores it: every field of saferp's `Location`, in its order, with empty optional fields as null
 * rather than absent. Write sites through this so erp-ocr's documents look like saferp's in MongoDB.
 */
export function storedLocation(site: Location): Location;
export function storedLocation(site: MaybeTimestamps<Location>): MaybeTimestamps<Location>;
export function storedLocation(site: MaybeTimestamps<Location>): MaybeTimestamps<Location> {
  const { address } = site;
  return {
    _id: site._id,
    contract: site.contract,
    groupId: site.groupId,
    name: site.name,
    type: site.type,
    contractualName: site.contractualName ?? null,
    contractualCode: site.contractualCode ?? null,
    description: site.description,
    remarks: site.remarks,
    organization: site.organization ?? null,
    division: site.division ?? null,
    region: site.region ?? null,
    address: {
      address1: address.address1,
      address2: address.address2 ?? null,
      address3: address.address3 ?? null,
      chiAddress1: address.chiAddress1,
      chiAddress2: address.chiAddress2 ?? null,
      chiAddress3: address.chiAddress3 ?? null,
    },
    addressRecord: site.addressRecord,
    geometry: site.geometry ?? null,
    inspectionFrequency: site.inspectionFrequency,
    inspectionSystemCode: site.inspectionSystemCode,
    normalOpeningPeriods: site.normalOpeningPeriods,
    closingPeriods: site.closingPeriods,
    inspectionOpeningPeriods: site.inspectionOpeningPeriods,
    contacts: site.contacts ?? null,
    defaultInspectionTeam: site.defaultInspectionTeam ?? null,
    defaultEmergencyCallTeam: site.defaultEmergencyCallTeam ?? null,
    extraFields: site.extraFields,
    assignedAt: site.assignedAt ?? null,
    fs251DeadlineAt: site.fs251DeadlineAt ?? null,
    ...(site.createdAt && { createdAt: site.createdAt }),
    ...(site.updatedAt && { updatedAt: site.updatedAt }),
  };
}
