import type { Address, Fs251Record } from '@erp-ocr/schema';

import { normalize, terms, weightedWording } from './wording';

/**
 * The address of the site an FS251 is filed under: the address is the sublocation, saferp's `address.address1`
 * (地點名稱), as `mergeFs251WithContractualLocation` fills it.
 */
export function siteAddress(record: Pick<Fs251Record, 'premises'>): string {
  return record.premises.replace(/\s+/g, ' ').trim();
}

/**
 * The code of a new site, saferp's `name` (地點代碼): its contractual location's code and the next number among the
 * sites already filed there, as `A1.1.1`, `A1.1.2`. A site whose name does not follow the pattern does not count.
 */
export function nextSiteCode(contractualCode: string, siblings: readonly { name: string | null }[]): string {
  const prefix = `${contractualCode}.`;
  const numbers = siblings
    .map((site) => site.name ?? '')
    .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
    .map((name) => Number(name.slice(prefix.length)));
  return `${prefix}${Math.max(0, ...numbers) + 1}`;
}

/** A site's English lines as one address, for comparing with FS251 premises. */
export const joinedAddress = (address: Pick<Address, 'address1' | 'address2' | 'address3'>) =>
  [address.address1, address.address2, address.address3].filter(Boolean).join(', ');

/** A site address counts as the same site at or above this similarity. */
export const SAME_SITE_SIMILARITY = 0.85;

/** Terms carrying digits: floors, block, room and store numbers, licence numbers. */
const numberedTerms = (name: string) => new Set(terms(name).filter((term) => /\d/.test(term)));

/**
 * How similar two sublocation names are, between 0 and 1, by the PoC's wording comparison with every term weighted
 * equally. Names whose numbered terms differ ("1/F" and "2/F", "DG Store No. 1" and "No. 2") are different sites.
 * The lower of the two directions counts, so a longer name that adds a store or room is a different site.
 */
export function siteSimilarity(a: string, b: string): number {
  if (normalize(a) === normalize(b)) return 1;
  const [x, y] = [numberedTerms(a), numberedTerms(b)];
  if (x.size !== y.size || [...x].some((term) => !y.has(term))) return 0;
  const flat = () => 1;
  return Math.min(weightedWording(a, b, flat), weightedWording(b, a, flat));
}

/** The site whose address lines together are most similar, if any is similar enough to be the same site. */
export function findSameSite<Site extends { address: Pick<Address, 'address1' | 'address2' | 'address3'> }>(
  address: string,
  sites: readonly Site[],
): Site | undefined {
  let best: { site: Site; score: number } | undefined;
  for (const site of sites) {
    const score = siteSimilarity(address, joinedAddress(site.address));
    if (score >= SAME_SITE_SIMILARITY && (!best || score > best.score)) best = { site, score };
  }
  return best?.site;
}
