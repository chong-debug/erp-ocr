import type { ContractualLocation, Location } from '@erp-ocr/schema';

/** What a site can take from its contractual location. */
export type LocationParent = Pick<
  ContractualLocation,
  | 'contractualName'
  | 'region'
  | 'department'
  | 'address'
  | 'geometry'
  | 'defaultInspectionTeam'
  | 'defaultEmergencyCallTeam'
>;

/**
 * A site with what it lacks taken from its contractual location: contractual name, region, division (saferp labels
 * the contractual location's `department` and the site's `division` both 部門), Chinese address line 1, position and
 * the default inspection and emergency call teams. Values the site has are kept. Returns the site itself when there
 * is nothing to take.
 */
export function inheritFromContractualLocation<Site extends Location>(site: Site, parent: LocationParent | undefined) {
  if (!parent) return site;
  const inherited = {
    contractualName: site.contractualName || parent.contractualName || site.contractualName,
    region: site.region || parent.region || site.region,
    division: site.division || parent.department || site.division,
    geometry: site.geometry ?? parent.geometry ?? site.geometry,
    defaultInspectionTeam: site.defaultInspectionTeam ?? parent.defaultInspectionTeam ?? site.defaultInspectionTeam,
    defaultEmergencyCallTeam:
      site.defaultEmergencyCallTeam ?? parent.defaultEmergencyCallTeam ?? site.defaultEmergencyCallTeam,
  };
  const chiAddress1 = site.address.chiAddress1 || parent.address.chiAddress1;
  const same =
    chiAddress1 === site.address.chiAddress1 &&
    (Object.keys(inherited) as (keyof typeof inherited)[]).every((key) => inherited[key] === site[key]);
  return same ? site : { ...site, ...inherited, address: { ...site.address, chiAddress1 } };
}

/** The contractual location a site is filed under, by contract and code, as saferp relates them. */
export function parentOf<Parent extends Pick<ContractualLocation, 'contract' | 'contractualCode'>>(
  site: Pick<Location, 'contract' | 'contractualCode'>,
  parents: readonly Parent[],
): Parent | undefined {
  return parents.find((p) => p.contract.equals(site.contract) && p.contractualCode === site.contractualCode);
}
