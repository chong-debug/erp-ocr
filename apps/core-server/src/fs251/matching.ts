import type { ContractualLocation, Fs251Candidate, Fs251Match, GeoEvidence } from '@erp-ocr/schema';

import { geoComparison, type GeoPoint, resolvedPoints } from './geography';
import { inverseFrequencies, normalize, weightedWording } from './wording';

/** What matching reads from a record. */
export interface MatchInput {
  premises: string;
  warnings: readonly string[];
  geography: readonly GeoEvidence[];
}

/** What matching reads from a contractual location. */
export type MatchLocation = Pick<
  ContractualLocation,
  '_id' | 'contractualCode' | 'contractualName' | 'structureNumber' | 'warnings' | 'geometry'
>;

/** Warnings that keep a record from being accepted automatically. */
const BLOCKING_WARNING =
  /illegible|incomplete|multiple premises|conflict|unreadable|page limit|missing address|unverified OCR|uncertain page orientation/i;

/** Structure identifiers such as `HF37A`, with leading zeros removed from the number. */
export function structureIds(s: string): string[] {
  return [
    ...new Set(
      (s.toUpperCase().match(/\b[HKN][FS]\d{2,3}[A-Z]?\b/g) ?? []).map((id) => id.replace(/([A-Z]{2})0+(\d)/, '$1$2')),
    ),
  ];
}

/** The location's coordinates as a point; contractual locations carry no ALS address. */
function locationPoints(location: MatchLocation): GeoPoint[] {
  const [longitude, latitude] = location.geometry?.coordinates ?? [];
  return longitude === undefined || latitude === undefined ? [] : [{ geoAddress: null, latitude, longitude }];
}

/** How closely the premises word a location name, with the reason for the score. */
function wordingScore(premises: string, name: string, weights: (term: string) => number) {
  const premise = normalize(premises);
  const norm = normalize(name);
  if (premise === norm) return { score: 0.99, reason: 'Tender name: exact normalized wording' };
  if (norm.length > 16 && premise.includes(norm)) return { score: 0.9, reason: 'Tender name: name occurs in premises' };
  return { score: weightedWording(premises, name, weights) * 0.92, reason: 'Tender name: IDF-weighted wording' };
}

/**
 * Rank the contract's locations for one record, ported from the SAIF OCR PoC without its handover aliases. Wording
 * scores the names; a shared structure identifier nearly decides, a different one or a different block rules a
 * location out. Geography may reorder close wording matches but never raises a score. A record is accepted
 * automatically only on a confirmed list, with a clear winner, no conflicts and no blocking warning.
 */
export function matchRecord(record: MatchInput, locations: readonly MatchLocation[], confirmed: boolean): Fs251Match {
  if (!record.premises.trim()) return { status: 'unmatched', candidates: [], acceptedLocationId: null };
  const premise = normalize(record.premises);
  const ids = structureIds(record.premises);
  const weights = inverseFrequencies(locations.map((location) => [location.contractualName]));
  const recordPoints = resolvedPoints(record.premises, [...record.geography]);
  const candidates = locations
    .map((location): Fs251Candidate => {
      const wording = wordingScore(record.premises, location.contractualName, weights);
      let score = wording.score;
      const reasons = [wording.reason];
      const conflicts: string[] = [];
      const targetIds = structureIds(`${location.structureNumber ?? ''} ${location.contractualName}`);
      if (ids.length && targetIds.length) {
        if (ids.some((id) => targetIds.includes(id))) {
          score = Math.max(score, 0.995);
          reasons.push('Same structure identifier');
        } else {
          score = Math.min(score, 0.1);
          conflicts.push('Different structure identifiers');
        }
      }
      const recordBlock = premise.match(/\bblock\s+([a-z0-9]+)\b/)?.[1];
      const locationBlock = normalize(location.contractualName).match(/\bblock\s+([a-z0-9]+)\b/)?.[1];
      const generic = ['old', 'main', 'special'];
      if (
        recordBlock &&
        locationBlock &&
        recordBlock !== locationBlock &&
        !generic.includes(recordBlock) &&
        !generic.includes(locationBlock)
      ) {
        score = Math.min(score, 0.35);
        conflicts.push('Different block identifiers');
      }
      conflicts.push(...location.warnings);
      return {
        contractualLocation: location._id,
        contractualCode: location.contractualCode,
        contractualName: location.contractualName,
        score: Number(score.toFixed(4)),
        wordingScore: wording.score,
        geography: geoComparison(recordPoints, locationPoints(location)),
        reasons,
        conflicts,
      };
    })
    .sort((a, b) => b.score - a.score)
    .filter((candidate) => candidate.score >= 0.2);

  // Geography may reorder only genuinely close wording matches, without increasing their scores.
  const lexicalBest = Math.max(0, ...candidates.map((c) => c.wordingScore));
  const close = candidates.filter(
    (c) => c.wordingScore >= 0.65 && c.wordingScore >= lexicalBest - 0.06 && !c.conflicts.length,
  );
  const slots = close.filter((c) => c.geography);
  const ranked = [...slots].sort(
    (a, b) =>
      Number(b.geography!.sameAddress) - Number(a.geography!.sameAddress) ||
      Math.floor(a.geography!.distanceMeters / 100) - Math.floor(b.geography!.distanceMeters / 100) ||
      b.score - a.score,
  );
  let index = 0;
  for (let i = 0; i < candidates.length; i++) {
    if (slots.includes(candidates[i]!)) candidates[i] = ranked[index++]!;
  }
  for (const c of close) {
    if (!c.geography) continue;
    c.reasons.push(
      c.geography.sameAddress
        ? 'Same resolved GeoAddress'
        : `Resolved geographic distance: ${Math.round(c.geography.distanceMeters)} m`,
    );
    if (!c.geography.sameAddress && c.geography.distanceMeters > 1000) {
      c.conflicts.push('Resolved addresses are over 1 km apart; review geographic evidence');
    }
  }
  candidates.splice(5);

  const [best, ...others] = candidates;
  const margin = best ? best.score - Math.max(0, ...others.map((c) => c.score)) : 0;
  const blocking = record.warnings.some((warning) => BLOCKING_WARNING.test(warning));
  const accept = confirmed && !!best && best.score >= 0.985 && margin >= 0.15 && !best.conflicts.length && !blocking;
  return {
    status: accept ? 'accepted_auto' : best ? 'awaiting_review' : 'unmatched',
    candidates,
    acceptedLocationId: accept ? best.contractualLocation : null,
  };
}
