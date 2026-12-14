import { createHash, randomUUID } from 'node:crypto';

import type { GeoCandidate, GeoEvidence, JsonObject, JsonValue } from '@erp-ocr/schema';

import { terms } from './wording';

/** A point to compare; contractual locations have coordinates but no ALS address. */
export type GeoPoint = Pick<GeoCandidate, 'geoAddress' | 'latitude' | 'longitude'>;

/** The building part of an address: rooms, units and floors are removed, blocks and Chinese names kept. */
export function buildingQuery(address: string): string {
  return address
    .replace(/\b(?:room|unit|suite|flat)\s*[A-Za-z]*\d[\w/-]*(?:\s*(?:and|&)\s*[A-Za-z]*\d[\w/-]*)?\s*[,;]?/gi, '')
    .replace(/\b(?:\d+(?:st|nd|rd|th)?\s*(?:floor|\/F)|[BLG]\/F)\b\s*[,;]?/gi, '')
    .replace(/(?:地下|地庫|\d+樓|\d+層|\d+[A-Za-z]?室)/g, '')
    .replace(/[,;]\s*[,;]/g, ',')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A part of an ALS answer, absent when the answer leaves it out. */
type Part = JsonValue | undefined;

const isObject = (value: Part): value is JsonObject | JsonValue[] => typeof value === 'object' && value !== null;
const field = (value: Part, key: string): Part => (isObject(value) && !Array.isArray(value) ? value[key] : undefined);
const text = (value: Part): string | undefined => (typeof value === 'string' && value ? value : undefined);
const list = (value: Part): JsonValue[] => (Array.isArray(value) ? value : value ? [value] : []);
/** Every string inside a value, depth first. */
const strings = (value: Part): string[] =>
  typeof value === 'string' ? [value] : isObject(value) ? Object.values(value).flatMap(strings) : [];

/** A latitude or longitude as ALS gives it: a number or numeric string. */
function coordinate(value: Part): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || value === '')) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Address candidates in an ALS answer; points outside Hong Kong and suggestions without coordinates are skipped. */
export function parseSuggestions(raw: JsonValue): GeoCandidate[] {
  const suggestions = list(field(field(raw, 'AddressLookupResult') ?? raw, 'SuggestedAddress'));
  const result: GeoCandidate[] = [];
  for (const suggestion of suggestions) {
    const premises = field(field(suggestion, 'Address'), 'PremisesAddress');
    if (!isObject(premises)) continue;
    const en = field(premises, 'EngPremisesAddress') ?? {};
    const zh = field(premises, 'ChiPremisesAddress') ?? {};
    const english = strings(en).join(' ');
    const chinese = strings(zh).join(' ');
    const buildingName = text(field(en, 'BuildingName'));
    const estateName = text(field(field(en, 'EngEstate'), 'EstateName'));
    const chiBuildingName = text(field(zh, 'BuildingName'));
    const chiEstateName = text(field(field(zh, 'ChiEstate'), 'EstateName'));
    // A parent building name is not an exact match for a query that names a block.
    const block = field(en, 'EngBlock');
    const chiBlock = field(zh, 'ChiBlock');
    const withBlock = (name: string | undefined) =>
      name && text(field(block, 'BlockNo'))
        ? `${name} ${text(field(block, 'BlockDescriptor')) ?? 'Block'} ${text(field(block, 'BlockNo'))}`
        : name;
    const withChiBlock = (name: string | undefined) =>
      name && text(field(chiBlock, 'BlockNo'))
        ? `${name} ${text(field(chiBlock, 'BlockNo'))}${text(field(chiBlock, 'BlockDescriptor')) ?? '座'}`
        : name;
    const buildingNames = [
      withBlock(buildingName),
      withChiBlock(chiBuildingName),
      withBlock(estateName),
      withChiBlock(chiEstateName),
    ].filter((name): name is string => !!name);
    for (const point of list(field(premises, 'GeospatialInformation'))) {
      const latitude = coordinate(field(point, 'Latitude'));
      const longitude = coordinate(field(point, 'Longitude'));
      if (latitude === null || longitude === null) continue;
      if (latitude < 22 || latitude > 23 || longitude < 113 || longitude > 115) continue;
      const geoAddress = text(field(premises, 'GeoAddress')) ?? null;
      const id = createHash('sha256')
        .update(JSON.stringify([geoAddress, english, chinese, latitude, longitude]))
        .digest('hex')
        .slice(0, 24);
      if (result.some((candidate) => candidate.id === id)) continue;
      result.push({
        id,
        geoAddress,
        label: english || chinese || geoAddress || 'Address',
        english,
        chinese,
        buildingNames,
        latitude,
        longitude,
        providerScore: coordinate(field(field(suggestion, 'ValidationInformation'), 'Score')),
      });
    }
  }
  return result;
}

const signature = (s: string) => terms(s).sort().join('|');

/** Select a candidate automatically only when it is the single result and names exactly the queried building. */
export function automaticSelection(query: string, candidates: readonly GeoCandidate[]): string | null {
  const [only] = candidates;
  if (candidates.length !== 1 || !only) return null;
  const key = signature(query);
  return key && [only.english, only.chinese, ...only.buildingNames].some((name) => signature(name) === key)
    ? only.id
    : null;
}

/** Record one ALS answer as evidence for `sourceText`. */
export function makeEvidence(sourceText: string, query: string, raw: JsonValue, retrievedAt = new Date()): GeoEvidence {
  const candidates = parseSuggestions(raw);
  const selectedId = automaticSelection(query, candidates);
  return {
    id: randomUUID(),
    sourceText,
    query,
    provider: 'Hong Kong ALS',
    active: true,
    status: selectedId ? 'resolved' : candidates.length ? 'ambiguous' : 'unresolved',
    selectedId,
    selection: selectedId ? 'automatic' : null,
    selectedAt: selectedId ? retrievedAt : null,
    candidates,
    raw,
    retrievedAt,
  };
}

/** The selected points of the active, resolved evidence for `text`. */
export function resolvedPoints(text: string, evidence: readonly GeoEvidence[] = []): GeoCandidate[] {
  return evidence
    .filter((e) => e.active && e.sourceText === text && e.status === 'resolved')
    .flatMap((e) => e.candidates.filter((candidate) => candidate.id === e.selectedId));
}

export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const lat = (b.latitude - a.latitude) * rad;
  const lon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(lon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

/** Whether two sets of points share an ALS address, and their closest distance; null when either is empty. */
export function geoComparison(
  a: readonly GeoPoint[],
  b: readonly GeoPoint[],
): { sameAddress: boolean; distanceMeters: number } | null {
  if (!a.length || !b.length) return null;
  const sameAddress = a.some((x) => x.geoAddress && b.some((y) => x.geoAddress === y.geoAddress));
  return { sameAddress, distanceMeters: Math.min(...a.flatMap((x) => b.map((y) => distanceMeters(x, y)))) };
}
