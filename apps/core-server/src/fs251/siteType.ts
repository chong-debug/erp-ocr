import type { LocationType } from '@erp-ocr/schema';

import { type RecordWithRows, recordRows } from './recordRows';

/** Part 1 codes of the fire service systems a building installs, rather than portable equipment. */
const SYSTEM_CODES = [1, 4, 13, 15, 16, 28, 30];

/** The numeric codes of the certificate's Part 1 rows, as tesseract or the vision model read them. */
export function part1Codes(record: RecordWithRows): number[] {
  return recordRows(record)
    .inspectionItems.map((row) => row.code)
    .filter((code): code is number => Number.isInteger(code) && code! > 0);
}

/**
 * The 類別 (saferp `Location.type`) that a certificate's Part 1 codes suggest, or null. Derived from saferp's
 * sublocations, whose `inspectionSystemCode` holds these codes: it matches their 類別 for 688 of 724 with usable codes.
 * A person confirms it on approval.
 */
export function suggestSiteType(codes: readonly number[]): LocationType | null {
  const set = new Set(codes);
  const has = (...wanted: number[]) => wanted.some((code) => set.has(code));
  if (!set.size) return null;
  if (has(...SYSTEM_CODES)) return 'FS System';
  if (has(3)) return [...set].every((code) => code === 3 || code === 100) ? 'FM200 System' : 'FS System';
  if (has(19, 24, 25)) return 'FE';
  if (has(10)) return 'Emergency Generator';
  if (has(12)) return 'E-Light / Exit Sign';
  if (has(11)) return 'Central Battery System';
  if (has(34)) return 'Street Fire Hydrant System';
  if (has(20)) return 'Fixed Foam System';
  if (has(31)) return 'VAC Dry Contact';
  if (set.size === 1 && has(35)) return 'FS System';
  return null;
}

/** The 類別 suggested for a record's sublocation. */
export const suggestedType = (record: RecordWithRows) => suggestSiteType(part1Codes(record));
