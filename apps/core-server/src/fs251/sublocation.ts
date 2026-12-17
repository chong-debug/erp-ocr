import type { Fs251Record } from '@erp-ocr/schema';

import { normalize, terms, weightedWording } from './wording';

/**
 * The sublocation an FS251 names, from its premises fields: Block and Name of Building as the vision model read them,
 * from the printed boxes or, on a free-text form, split from the printed address. Without a building it is the
 * whole printed address, as saferp's merge names a site.
 */
export function sublocationName(record: Pick<Fs251Record, 'premises' | 'vision'>): string {
  const premises = record.vision?.response.certificate?.premises;
  const building = premises?.building?.trim();
  if (building) return [premises?.block?.trim(), building].filter(Boolean).join(', ');
  return record.premises.replace(/\s+/g, ' ').trim();
}

/** A site name counts as the same sublocation at or above this similarity. */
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

/** The site with the most similar name, if any is similar enough to be the same sublocation. */
export function findSameSite<Site extends { name: string | null }>(
  name: string,
  sites: readonly Site[],
): Site | undefined {
  let best: { site: Site; score: number } | undefined;
  for (const site of sites) {
    const score = siteSimilarity(name, site.name ?? '');
    if (score >= SAME_SITE_SIMILARITY && (!best || score > best.score)) best = { site, score };
  }
  return best?.site;
}
