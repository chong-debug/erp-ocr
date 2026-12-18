import type { Address, Fs251Record, Geometry, Location } from '@erp-ocr/schema';

import { inheritFromContractualLocation, type LocationParent } from '../providers/inheritLocation';
import { resolvedPoints } from './geography';
import { part1Codes } from './siteType';
import { siteAddress } from './sublocation';
import { terms } from './wording';

const printedForm = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const tidy = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:/–—-]+|[\s,;:/–—-]+$/g, '')
    .trim();

type EnglishLines = Pick<Address, 'address1' | 'address2' | 'address3'>;

/** saferp's 樓層 for a site that is a whole building, as its sublocations without a floor or room record it. */
export const WHOLE_BUILDING = 'Whole Building';

/** Box labels local OCR reads into the premises of a boxed form ("Name of Building", "Name of"). */
const FORM_LABELS = /\bname of(?:\s+(?:building|street\s*\/\s*lot|estate\s*\/\s*village))?\b/gi;
/** A floor or range of floors, as saferp writes 樓層: `G/F`, `1/F`, `B/F,G/F-11/F,R/F`, `Ground Floor`. */
const FLOOR_TOKEN = String.raw`(?:\d{1,2}|[GMR]|LG\d?|UG|B\d?)\s*\/\s*F`;
const FLOOR = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${FLOOR_TOKEN}(?:\s*(?:-|–|to|&|and|,)\s*${FLOOR_TOKEN})*|(?:ground|basement|roof|mezzanine|\d{1,2}(?:st|nd|rd|th))\s+floor|whole building)(?![\p{L}\p{N}])`,
  'iu',
);
/** A street or lot: a name ending in a street word, or a numbered address ("No. 4 …", "2 Kiu Lok Square"). */
const STREET =
  /\b(?:road|rd|street|st|avenue|ave|lane|path|drive|terrace|square|circuit|crescent|highway|boulevard)\b\.?|^(?:no\.?\s*)?\d+[a-z]?\s+\p{L}/iu;
/** The territory box of the form, and how certificates print it. */
const TERRITORY = /^(?:n\.?\s*t\.?|h\.?\s*k\.?|kln|kowloon|new territories|hong kong)$/i;

/**
 * The share of a segment's words that the contractual location's name also has: how far the segment names the
 * building the contractual location is.
 */
function sharedWithName(segment: string, nameTerms: ReadonlySet<string>): number {
  const own = terms(segment);
  return own.length ? own.filter((term) => nameTerms.has(term)).length / own.length : 0;
}

/**
 * The English address lines of the site an FS251 is filed under, as saferp writes them: 地點名稱 (`address1`) the
 * building, 樓層 (`address2`) the floor, 子位置 (`address3`) the room or store; no street or district. Text rules on
 * the printed premises, no model:
 *
 * 1. The premises are cut into parts at commas, slashes and dashes. Form box labels read by local OCR are removed.
 * 2. The street or lot and everything after it, and trailing territory and district parts, are dropped. The
 *    district and estate the vision model read, when it ran, name those parts; they do not decide anything else.
 * 3. The floor is taken out wherever it is printed.
 * 4. The building is the run of parts that share more than half their words with the contractual location's name;
 *    parts before it (an owner such as "Hospital Authority") are dropped and parts after it are the room or store.
 *    When no part shares the name, the first part is the building.
 * 5. With neither a floor nor a room, the site is the whole building, saferp's `Whole Building`.
 */
export function siteAddressLines(
  record: Pick<Fs251Record, 'premises' | 'vision'>,
  contractualName: string,
): EnglishLines {
  const premises = record.vision?.response.certificate?.premises;
  const hints = new Set(
    [premises?.district, premises?.estateOrVillage].filter((hint): hint is string => !!hint?.trim()).map(printedForm),
  );
  let parts = siteAddress(record)
    .replace(FORM_LABELS, ' ')
    .split(/\s*[,;/]\s+|\s+[–—-]\s+|\s+\/\s*/)
    .map(tidy)
    .filter(Boolean);
  const street = parts.findIndex((part, index) => index > 0 && STREET.test(part) && !FLOOR.test(part));
  if (street > 0) parts = parts.slice(0, street);
  while (parts.length > 1 && (TERRITORY.test(parts.at(-1)!) || hints.has(printedForm(parts.at(-1)!)))) parts.pop();

  let floor: string | null = null;
  parts = parts
    .map((part) => {
      const found = part.match(FLOOR)?.[0];
      if (!found || floor) return part;
      floor = /whole building/i.test(found) ? WHOLE_BUILDING : found.replace(/\s+/g, '').toUpperCase();
      return tidy(part.replace(found, ' '));
    })
    .filter(Boolean);
  if (!parts.length) return { address1: siteAddress(record), address2: floor ?? WHOLE_BUILDING };

  const nameTerms = new Set(terms(contractualName));
  const named = parts.map((part) => sharedWithName(part, nameTerms) > 0.5);
  const firstNamed = named.indexOf(true);
  const start = firstNamed === -1 ? 0 : firstNamed;
  let end = start + 1;
  while (firstNamed !== -1 && end < parts.length && named[end]) end++;
  const building = parts.slice(start, end).join(', ');
  const room = parts.slice(end).join(', ') || null;
  return { address1: building, address2: floor ?? (room ? null : WHOLE_BUILDING), address3: room };
}

/** The Chinese address of the address chosen for an FS251's premises in the ALS lookup, if any. */
export function siteChineseAddress(record: Pick<Fs251Record, 'premises' | 'geography'>): string | null {
  return resolvedPoints(record.premises, record.geography).find((point) => point.chinese)?.chinese ?? null;
}

/**
 * A printed date as the FS251 shows it, day first (`15/03/2024`, `15-3-24`, `15.03.2024`), as saferp's `parseDate`
 * reads `Completion Date`; null when it is not such a date.
 */
export function parsePrintedDate(text: string): Date | null {
  const match = text.trim().match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/);
  if (!match) return null;
  const [day, month, year] = match.slice(1).map(Number) as [number, number, number];
  const fullYear = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

/**
 * When an FS251 certificate expires, by saferp's rule (`computeFs251DeadlineFromIssuedAt` on the earliest Part 1
 * `Completion Date`): one year less a day after the earliest annual inspection. Null without a readable date.
 */
export function certificateDeadline(record: Pick<Fs251Record, 'vision'>): Date | null {
  const rows = record.vision?.response.certificate?.parts.part1AnnualInspection.rows ?? [];
  const dates = rows
    .map((row) => (row.completionDate ? parsePrintedDate(row.completionDate) : null))
    .filter((date): date is Date => date !== null);
  if (!dates.length) return null;
  const earliest = new Date(Math.min(...dates.map((date) => date.getTime())));
  earliest.setUTCFullYear(earliest.getUTCFullYear() + 1);
  earliest.setUTCDate(earliest.getUTCDate() - 1);
  return earliest;
}

type FiledRecord = Pick<Fs251Record, 'premises' | 'vision' | 'geography'>;

/**
 * A site with what it lacks filled in: first what it inherits from its contractual location
 * (`inheritFromContractualLocation`), then from its filed FS251 records the Chinese address and position of the ALS
 * address chosen for the premises, saferp's address lines (`siteAddressLines`) while line 1 is still the whole
 * premises as earlier filing wrote it, the Part 1 codes as 檢查系統編號 (`inspectionSystemCode`) and the FS251 expiry
 * date of its newest certificate. Values a person entered are kept. Null when nothing changes.
 */
export function filledSite(
  site: Location,
  records: readonly FiledRecord[],
  parent: (LocationParent & { contractualName: string }) | undefined,
): Location | null {
  const first = <Value>(values: readonly (Value | null | undefined)[]) => values.find((value) => !!value) ?? null;
  const inherited = inheritFromContractualLocation(site, parent);
  const asWritten = site.address.address2 || site.address.address3 ? undefined : site.address.address1;
  const splitFrom = records.find((record) => asWritten && printedForm(siteAddress(record)) === printedForm(asWritten));
  const lines = splitFrom && parent ? siteAddressLines(splitFrom, parent.contractualName) : null;
  const point = first(records.map((record) => resolvedPoints(record.premises, record.geography)[0]));
  const geometry: Geometry | null =
    inherited.geometry ?? (point ? { type: 'Point', coordinates: [point.longitude, point.latitude] } : null);
  const deadlines = records.map(certificateDeadline).filter((date): date is Date => date !== null);
  const newest = deadlines.length ? new Date(Math.max(...deadlines.map((date) => date.getTime()))) : null;
  const codes = [...new Set(records.flatMap(part1Codes))].sort((a, b) => a - b);
  const filled: Location = {
    ...inherited,
    address: {
      ...inherited.address,
      ...lines,
      chiAddress1: inherited.address.chiAddress1 || first(records.map(siteChineseAddress)) || '',
    },
    geometry,
    inspectionSystemCode: site.inspectionSystemCode.length ? site.inspectionSystemCode : codes,
    fs251DeadlineAt:
      newest && (!site.fs251DeadlineAt || newest > site.fs251DeadlineAt) ? newest : (site.fs251DeadlineAt ?? null),
  };
  const changed =
    (filled.region ?? null) !== (site.region ?? null) ||
    (filled.division ?? null) !== (site.division ?? null) ||
    JSON.stringify(filled.address) !== JSON.stringify(site.address) ||
    JSON.stringify(filled.geometry ?? null) !== JSON.stringify(site.geometry ?? null) ||
    filled.inspectionSystemCode.join() !== site.inspectionSystemCode.join() ||
    filled.fs251DeadlineAt?.getTime() !== site.fs251DeadlineAt?.getTime();
  return changed ? filled : null;
}
