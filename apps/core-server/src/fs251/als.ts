import { randomUUID } from 'node:crypto';

import { type GeoEvidence, JsonValue } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';

import { AppConfig } from '../config';
import { buildingQuery, makeEvidence } from './geography';

const LOOKUP_TIMEOUT_MS = 20_000;

/** The Hong Kong Address Lookup Service; tests replace it to avoid network calls. */
export class AlsGeocoder {
  @Inject() declare private appConfig: AppConfig;

  /** The raw ALS answer for one building query. */
  async lookup(query: string): Promise<JsonValue> {
    if (query.trim().length < 2 || query.length > 255) {
      throw new Error('Use a building lookup query between 2 and 255 characters.');
    }
    const url = new URL(this.appConfig.fs251.alsURL);
    url.searchParams.set('q', query);
    url.searchParams.set('n', '10');
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'Accept-Language': 'en,zh-Hant' },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Address lookup failed (${response.status}).`);
    return JsonValue.parse(await response.json());
  }
}

/** What geocoding reads from and writes to a record. */
export interface Geocodable {
  premises: string;
  geography: GeoEvidence[];
}

/**
 * Look up each building named in the premises, as the PoC's `geocodeRecord`. Existing evidence for the same premises
 * is kept unless it failed; new evidence replaces it as the active set. With `unavailable`, no lookup is made and the
 * failure is recorded with that message, which stops repeated calls to a service that is down.
 */
export async function geocodePremises<T extends Geocodable>(
  record: T,
  lookup: (query: string) => Promise<JsonValue>,
  unavailable?: string,
): Promise<T> {
  const sourceText = record.premises;
  if (!sourceText.trim()) return record;
  const current = record.geography.filter((e) => e.active && e.sourceText === sourceText);
  if (current.length && !current.some((e) => e.status === 'failed')) return record;
  const queries = [...new Set(sourceText.split(/;|\n/).map(buildingQuery).filter(Boolean))];
  const fresh: GeoEvidence[] = [];
  for (const query of queries) {
    try {
      if (unavailable) throw new Error(unavailable);
      fresh.push(makeEvidence(sourceText, query, await lookup(query)));
    } catch (error) {
      fresh.push({
        id: randomUUID(),
        sourceText,
        query,
        provider: 'Hong Kong ALS',
        active: true,
        status: 'failed',
        selectedId: null,
        selection: null,
        candidates: [],
        raw: null,
        retrievedAt: new Date(),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { ...record, geography: [...record.geography.map((e) => ({ ...e, active: false })), ...fresh] };
}
