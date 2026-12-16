import type { TenderColumnKeyword, TenderConfig, TenderKeywordColumn } from '@erp-ocr/schema';

/**
 * The built-in keyword list: the column headers of the built-in templates (the SAIF OCR PoC's), and the PoC's Chinese
 * discovery words for a venue. People and models add to it and remove from it (`TenderKeywordService`).
 */
export const DEFAULT_TENDER_KEYWORDS: readonly TenderColumnKeyword[] = [
  { text: 'Item', column: 'contractualCode' },
  { text: 'Name of Venue', column: 'contractualName' },
  { text: '地點', column: 'contractualName' },
  { text: '處所', column: 'contractualName' },
  { text: 'Division', column: 'department' },
  { text: 'Department', column: 'department' },
  { text: 'Region', column: 'region' },
];

/**
 * Phrases of a location schedule and of its price columns, from the PoC's discovery keywords; they name no location
 * field, so they stay fixed. A page with a schedule phrase or a contractual-name keyword, and a rate phrase, is a
 * schedule page, as in the PoC with its default keywords.
 */
export const SCHEDULE_PHRASES: readonly string[] = ['location schedule', 'coverage register', 'list of premises'];
export const RATE_PHRASES: readonly string[] = ['schedule of rates', 'price list', 'quantity', 'unit rate'];

/** Pages with these phrases list or illustrate schedules without being one; the PoC's exclude keywords. */
export const EXCLUDED_PAGE_PHRASES: readonly string[] = ['table of contents', 'sample form'];

/** What a job runs with unless told otherwise: the built-in keywords and the SAIF OCR PoC's thresholds. */
export const DEFAULT_TENDER_CONFIG: TenderConfig = {
  keywords: [...DEFAULT_TENDER_KEYWORDS],
  autoExtract: false,
  minimumScore: 0.75,
  tieMargin: 0.08,
  maxPages: 80,
};

/** The keywords of one column. */
export const keywordsFor = (keywords: readonly TenderColumnKeyword[], column: TenderKeywordColumn): string[] =>
  keywords.filter((k) => k.column === column).map((k) => k.text);
