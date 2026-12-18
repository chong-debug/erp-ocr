import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { Address, AddressRecord, Geometry, Location } from './Location';

/**
 * saferp `ContractualLocation`, field for field: an adopted, accepted location of the contract. Mail recipients are
 * contact IDs and default teams team IDs; erp-ocr has no contact or team records yet, so they start empty. What the
 * tender printed (emails, team names, source page, warnings, job) stays on the draft it was adopted from.
 */
export const ContractualLocation = z.object({
  _id: objectId(),
  groupId: z.string(),
  contract: objectId(),
  serviceReport: objectId().nullish(),
  contractualCode: z.string(),
  contractualName: z.string(),
  department: z.string().nullish(),
  address: Address,
  addressRecord: z.array(AddressRecord),
  region: z.string(),
  geometry: Geometry.nullish(),
  mailTo: z.array(objectId()).optional().describe("Contact's ID (Attn)"),
  mailCc: z.array(objectId()).optional().describe("Contact's ID (cc)"),
  defaultEmergencyCallTeam: objectId().nullish().describe("Team's ID"),
  defaultInspectionTeam: objectId().nullish().describe("Team's ID"),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type ContractualLocation = z.infer<typeof ContractualLocation>;

type MaybeTimestamps<Doc> = Omit<Doc, 'createdAt' | 'updatedAt'> &
  Partial<Pick<ContractualLocation, 'createdAt' | 'updatedAt'>>;

/**
 * A contractual location as saferp stores it: saferp's fields in its order, empty optional fields as null and empty
 * recipient lists as `[]`. Write contractual locations through this.
 */
export function storedContractualLocation(location: ContractualLocation): ContractualLocation;
export function storedContractualLocation(
  location: MaybeTimestamps<ContractualLocation>,
): MaybeTimestamps<ContractualLocation>;
export function storedContractualLocation(
  location: MaybeTimestamps<ContractualLocation>,
): MaybeTimestamps<ContractualLocation> {
  const { address } = location;
  return {
    _id: location._id,
    groupId: location.groupId,
    contract: location.contract,
    serviceReport: location.serviceReport ?? null,
    contractualCode: location.contractualCode,
    contractualName: location.contractualName,
    department: location.department ?? null,
    address: {
      address1: address.address1,
      address2: address.address2 ?? null,
      address3: address.address3 ?? null,
      chiAddress1: address.chiAddress1,
      chiAddress2: address.chiAddress2 ?? null,
      chiAddress3: address.chiAddress3 ?? null,
    },
    addressRecord: location.addressRecord,
    region: location.region,
    geometry: location.geometry ?? null,
    mailTo: location.mailTo ?? [],
    mailCc: location.mailCc ?? [],
    defaultEmergencyCallTeam: location.defaultEmergencyCallTeam ?? null,
    defaultInspectionTeam: location.defaultInspectionTeam ?? null,
    ...(location.createdAt && { createdAt: location.createdAt }),
    ...(location.updatedAt && { updatedAt: location.updatedAt }),
  };
}

/** saferp `ContractualLocationWithLocations`: a contractual location with the sites filed under its code. */
export const ContractualLocationWithLocations = z.object({
  contractualLocation: ContractualLocation,
  locationCount: z.number().int(),
  locations: z.array(Location),
});

export type ContractualLocationWithLocations = z.infer<typeof ContractualLocationWithLocations>;
