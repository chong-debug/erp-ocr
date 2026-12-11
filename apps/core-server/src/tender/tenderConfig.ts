/** Page discovery and template selection settings; the SAIF OCR PoC defaults. */
export const TENDER_CONFIG = {
  /** A schedule page mentions one of these… */
  keywords: ['Name of Venue', 'location schedule', 'coverage register', 'list of premises', '地點', '處所'],
  /** …and one of these… */
  supportingKeywords: ['Unit Rate', 'Quantity', 'schedule of rates', 'price list'],
  /** …and none of these. */
  excludeKeywords: ['table of contents', 'sample form'],
  /** Lowest template score that is accepted. */
  minimumScore: 0.75,
  /** Two templates closer than this are ambiguous, so neither is used. */
  tieMargin: 0.08,
  /** Schedules longer than this are refused. */
  maxPages: 80,
} as const;
