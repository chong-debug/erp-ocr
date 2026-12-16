import type { TenderResultStatus } from '@erp-ocr/schema';

import type { PageText } from './pdfText';
import { BUILTIN_TEMPLATES, type TableTemplate } from './tableTemplates';
import { LOW_TEXT_LENGTH } from './tenderAi';
import { TENDER_CONFIG } from './tenderConfig';
import {
  continuityWarnings,
  discoverTablePages,
  DUPLICATE_ITEM_WARNING,
  mergeLocations,
  parseTablePage,
  type ParsedLocation,
  selectTemplate,
  tableSections,
} from './tenderTable';

export interface TenderExtraction {
  status: TenderResultStatus;
  locations: ParsedLocation[];
  indexedPages: number;
  selectedPages: number[];
  failedPages: number[];
  lowTextPages: number[];
  warnings: string[];
}

export interface TenderExtractionOptions {
  /** Templates to parse with; the built-in ones by default. */
  templates?: readonly TableTemplate[];
  progress?: (pagesProcessed: number, totalPages: number, phase: string) => Promise<void> | void;
  signal?: AbortSignal;
}

/**
 * Read the location schedule of a tender with the built-in table templates, for free; ported from the SAIF OCR PoC
 * `runTenderTables` without its model steps.
 *
 * 1. Find the schedule pages by keyword (`discoverTablePages`).
 * 2. Split each page into table sections and pick the template that fits each one (`selectTemplate`). A section
 *    without headers right after a parsed page continues that page's table.
 * 3. Rebuild rows from the template's columns (`parseTablePage`) and merge rows of the same item.
 * 4. Report what needs review: unmatched sections, empty tables, duplicate items, numbering gaps and scanned pages.
 *
 * A tender this cannot read needs Full AI extraction (`discoverAndExtract`).
 */
export async function extractTender(
  pages: readonly PageText[],
  options: TenderExtractionOptions = {},
): Promise<TenderExtraction> {
  const templates = options.templates ?? BUILTIN_TEMPLATES;
  const warnings: string[] = [];
  const sectionWarnings: string[] = [];
  const failed = new Set<number>();
  const rows: ParsedLocation[] = [];
  let actionRequired = false;

  const selectedPages = discoverTablePages(pages, templates);
  if (selectedPages.length > TENDER_CONFIG.maxPages) {
    throw new Error(`The location schedule spans more than ${TENDER_CONFIG.maxPages} pages.`);
  }

  let previous: TableTemplate | undefined;
  let lastPage = 0;
  let done = 0;
  for (const page of pages.filter((p) => selectedPages.includes(p.page))) {
    options.signal?.throwIfAborted();
    await options.progress?.(done, selectedPages.length, `Parsing physical page ${page.page}`);
    let pageComplete = true;
    for (const [index, section] of tableSections(page, templates).entries()) {
      const label = `Page ${page.page}, section ${index + 1}`;
      const selection = selectTemplate(section, templates);
      let template = selection.template;
      let continuation = false;
      if (!template && previous?.headerlessContinuation && page.page === lastPage + 1) {
        if (parseTablePage(section, previous, true).length) {
          template = previous;
          continuation = true;
        }
      }
      if (!template) {
        actionRequired = true;
        pageComplete = false;
        sectionWarnings.push(...selection.warnings.map((w) => `${label}: ${w}`));
        if (!selection.warnings.some((w) => w.includes('too close'))) {
          sectionWarnings.push(`${label}: No table template fits this section; run Full AI extraction (paid).`);
        }
        continue;
      }
      const extracted = parseTablePage(section, template, continuation);
      rows.push(...extracted);
      previous = template;
      if (!extracted.length) {
        pageComplete = false;
        failed.add(page.page);
        sectionWarnings.push(`${label}: Table schema matched but no rows were reconstructed; review source layout.`);
      }
    }
    if (!pageComplete) previous = undefined;
    lastPage = page.page;
    done++;
  }

  if (!selectedPages.length) {
    actionRequired = true;
    warnings.push('No schedule pages found by keyword. Run Full AI extraction (paid) to let a model find them.');
  }
  const locations = mergeLocations(rows);
  if (locations.some((l) => l.warnings.includes(DUPLICATE_ITEM_WARNING))) {
    actionRequired = true;
    warnings.push('Conflicting duplicate item descriptions need review before adoption.');
  }
  const lowTextPages = pages.filter((p) => p.text.trim().length < LOW_TEXT_LENGTH).map((p) => p.page);
  if (lowTextPages.length) {
    warnings.push(
      `${lowTextPages.length} pages have insufficient native text. Keyword discovery cannot establish coverage of scans; run Full AI extraction (paid).`,
    );
  }
  warnings.push(...sectionWarnings, ...continuityWarnings(locations));
  return {
    status: failed.size
      ? 'incomplete'
      : actionRequired
        ? 'action_required'
        : locations.length
          ? 'review_required'
          : 'incomplete',
    locations,
    indexedPages: pages.length,
    selectedPages,
    failedPages: [...failed].sort((a, b) => a - b),
    lowTextPages,
    warnings: [...new Set(warnings)],
  };
}
