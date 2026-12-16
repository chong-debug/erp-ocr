import type {
  TableTemplate,
  TableTemplateBody,
  TenderConfig,
  TenderResultStatus,
  TenderSectionResult,
} from '@erp-ocr/schema';

import { cacheKeys, discoverSchedules, learnStructure, readNonTable } from './learnTender';
import type { PageText } from './pdfText';
import { BUILTIN_TEMPLATES } from './tableTemplates';
import {
  checkImageRow,
  LOW_TEXT_LENGTH,
  ModelNoResponseError,
  rowTexts,
  STOPPING_FAILURE,
  type TenderModelCaller,
} from './tenderAi';
import { DEFAULT_TENDER_CONFIG } from './tenderConfig';
import {
  applyKeywords,
  continuityWarnings,
  discoverTablePages,
  DUPLICATE_ITEM_WARNING,
  isHeader,
  mergeLocations,
  MIXED_NAME_WARNING,
  NO_HEADINGS,
  parseTablePage,
  type ParsedLocation,
  selectTemplate,
  type TableHeadings,
  tableSections,
  templateMatch,
} from './tenderTable';

export interface TenderExtraction {
  status: TenderResultStatus;
  locations: ParsedLocation[];
  indexedPages: number;
  selectedPages: number[];
  failedPages: number[];
  lowTextPages: number[];
  /** Schedule pages the templates could not read reliably, with why. */
  pagesNeedingAi: { page: number; reasons: string[] }[];
  sections: TenderSectionResult[];
  /** Schedule pages a model classified as not a table. */
  nonTablePages: number[];
  /** Draft templates learned by this run. */
  draftTemplates: { templateId: string; version: number }[];
  warnings: string[];
}

/** What the model steps need: the job's model caller, a page renderer and where to keep learned templates. */
export interface TenderModelSteps {
  call: TenderModelCaller;
  /** Renders a page as a PNG, for sections with too little native text. */
  image: (page: number) => Promise<Buffer>;
  /** Names the source, such as the files' hashes, for the response cache. */
  sourceKey: string;
  /** Stores a learned template as a draft and returns it with the identity it was stored under. */
  saveDraft: (template: TableTemplateBody, source: { page: number; section: number }) => Promise<TableTemplate>;
}

export interface TenderExtractionOptions {
  /** Templates to parse with, the built-in ones by default; their column headers come from the config's keywords. */
  templates?: readonly TableTemplate[];
  /** The tender settings; the defaults when left out. */
  config?: TenderConfig;
  /** `learn` and `direct` allow the model steps, as the `autoExtract` setting does. */
  action?: 'parse' | 'learn' | 'direct';
  /** Physical pages chosen by a person; keyword discovery when left out. */
  selectedPages?: readonly number[] | null;
  /** Required when a model step is allowed. */
  models?: TenderModelSteps;
  progress?: (pagesProcessed: number, totalPages: number, phase: string) => Promise<void> | void;
  signal?: AbortSignal;
}

/** How many template rankings a section result keeps. */
const RANKINGS_KEPT = 3;

/**
 * Read the location schedule of a tender with table templates, ported from the SAIF OCR PoC `runTenderTables`.
 *
 * 1. Find the schedule pages by keyword (`discoverTablePages`), or take the pages a person chose. When neither gives
 *    a page and model steps are allowed, the discovery model picks them (`discoverSchedules`).
 * 2. Split each page into table sections and pick the template that fits each one (`selectTemplate`). A section
 *    without headers right after a parsed page continues that page's table.
 * 3. A section no template fits needs a person, unless model steps are allowed: `learn` has the extraction model
 *    classify it and describe a table as a draft template, which is stored and then parsed with; `direct` also has
 *    it read the rows of a schedule that is not a table. The `autoExtract` setting allows both.
 * 4. Rebuild rows from the template's columns (`parseTablePage`), carrying section headings from page to page, and
 *    merge rows of the same item.
 * 5. Check each page (`pageReasons`) and report what needs review: pages the templates could not read reliably,
 *    duplicate items, numbering gaps and scanned pages. A summary page without a table is reported, not failed.
 *
 * A model failure that would stop every later request, or a model with no answer, ends the run; any other failure
 * fails its page and stops further model steps, as in the PoC.
 */
export async function extractTender(
  pages: readonly PageText[],
  options: TenderExtractionOptions = {},
): Promise<TenderExtraction> {
  const config = options.config ?? DEFAULT_TENDER_CONFIG;
  const templates = applyKeywords(options.templates ?? BUILTIN_TEMPLATES, config.keywords);
  const action = options.action ?? 'parse';
  const learnAllowed = action !== 'parse' || config.autoExtract;
  const directAllowed = action === 'direct' || config.autoExtract;
  const models = options.models;
  if (learnAllowed && !models) throw new Error("Model steps were allowed without the job's models.");
  const warnings: string[] = [];
  const sectionWarnings: string[] = [];
  const failed = new Set<number>();
  const nonTable = new Set<number>();
  const rows: ParsedLocation[] = [];
  const sections: TenderSectionResult[] = [];
  const learned: TableTemplate[] = [];
  let actionRequired = false;
  let stopped = false;

  const explicit = options.selectedPages ?? null;
  let selectedPages = explicit
    ? [...new Set(explicit)].sort((a, b) => a - b)
    : discoverTablePages(pages, templates, config);
  if (explicit && explicit.some((n) => !pages.some((p) => p.page === n))) {
    throw new Error('A chosen page is not in the tender.');
  }
  if (selectedPages.length > config.maxPages) {
    throw new Error(`The location schedule spans more than ${config.maxPages} pages.`);
  }
  if (!selectedPages.length && !explicit && learnAllowed && models) {
    await options.progress?.(0, 0, 'AI discovery: locating schedules from the full physical page index');
    try {
      const discovery = await discoverSchedules(pages, config, models.call, models.sourceKey);
      selectedPages = discovery.pages;
      warnings.push(...discovery.warnings);
      if (discovery.inspect) actionRequired = true;
    } catch (error) {
      rethrowIfFatal(error, options.signal);
      warnings.push(`AI discovery failed: ${message(error)}`);
      stopped = true;
      actionRequired = true;
    }
  }

  let previous: TableTemplate | undefined;
  let headings: TableHeadings = NO_HEADINGS;
  let lastPage = 0;
  let done = 0;
  const pagesNeedingAi: TenderExtraction['pagesNeedingAi'] = [];
  for (const page of pages.filter((p) => selectedPages.includes(p.page))) {
    options.signal?.throwIfAborted();
    await options.progress?.(done, selectedPages.length, `Parsing physical page ${page.page}`);
    if (stopped) {
      failed.add(page.page);
      done++;
      continue;
    }
    let pageComplete = true;
    const reasons: string[] = [];
    const pageRows: ParsedLocation[] = [];
    const usable = [...templates, ...learned];
    for (const [index, part] of tableSections(page, usable).entries()) {
      const selection = selectTemplate(part, usable, config);
      const section: TenderSectionResult = {
        page: page.page,
        section: index + 1,
        kind: 'uncertain',
        templateId: null,
        templateVersion: null,
        draft: false,
        rows: 0,
        warnings: [],
        rankings: selection.rankings.slice(0, RANKINGS_KEPT),
      };
      sections.push(section);
      let template = selection.template;
      let continuation = false;
      if (!template && previous?.headerlessContinuation && page.page === lastPage + 1) {
        if (parseTablePage(part, previous, true, headings).rows.length) {
          template = previous;
          continuation = true;
        }
      }
      if (!template) {
        if (isSummaryPage(part, usable)) {
          section.kind = 'non_table';
          section.warnings.push('Summary page without a location table; nothing read from it.');
          continue;
        }
        section.warnings.push(...selection.warnings);
        const ambiguous = selection.rankings.filter((r) => r.compatible && r.score >= config.minimumScore).length > 1;
        if (ambiguous || !learnAllowed || stopped || !models) {
          actionRequired = true;
          pageComplete = false;
          reasons.push('no table template fits');
          if (!learnAllowed && !ambiguous) {
            section.warnings.push(
              'Choose Learn new structure (paid) to classify this section and infer a draft template, or run Full AI extraction (paid).',
            );
          }
          continue;
        }
        await options.progress?.(
          done,
          selectedPages.length,
          `Learning table structure: physical page ${page.page}, section ${index + 1}`,
        );
        try {
          const images = part.text.trim().length < LOW_TEXT_LENGTH ? [await models.image(page.page)] : [];
          const output = await learnStructure(
            part,
            models.call,
            cacheKeys.learning(models.sourceKey, page.page, index),
            images,
          );
          section.kind = output.kind;
          section.warnings.push(output.reason, ...output.warnings);
          if (output.kind === 'table') {
            if (!output.template) throw new Error('Table classification returned no template.');
            // Saved first, so a draft that still needs correcting can be edited and previewed.
            const draft = await models.saveDraft(output.template, { page: page.page, section: index + 1 });
            const match = templateMatch(part, draft);
            if (!match.ranking.compatible) {
              actionRequired = true;
              pageComplete = false;
              reasons.push('learned template does not fit');
              section.templateId = draft.id;
              section.templateVersion = draft.version;
              section.draft = true;
              section.warnings.push(
                'Inferred draft does not match source columns; edit and preview it before approval.',
              );
              continue;
            }
            learned.push(draft);
            template = match.template;
            section.draft = true;
          } else if (output.kind === 'non_table') {
            nonTable.add(page.page);
            if (!directAllowed) {
              actionRequired = true;
              pageComplete = false;
              section.warnings.push('Non-table schedule: allow direct extraction (paid) to continue.');
              continue;
            }
            const result = await readNonTable(
              part,
              models.call,
              cacheKeys.direct(models.sourceKey, page.page, index),
              images,
            );
            section.warnings.push(
              'Direct LLM extraction of non-table content; review against source.',
              ...result.warnings,
            );
            const texts = rowTexts(
              part,
              result.rows.map((r) => r.item),
            );
            const extracted = result.rows.map((r, i) => ({
              ...checkImageRow(r, part, texts[i] ?? null),
              method: 'llm-direct-v1',
            }));
            pageRows.push(...extracted);
            section.rows = extracted.length;
            if (result.role !== 'location_schedule' || !extracted.length) {
              failed.add(page.page);
              pageComplete = false;
            }
            if (result.continuesBefore || result.continuesAfter) {
              section.warnings.push(
                'Source indicates continuation; include adjoining pages and rerun for complete coverage.',
              );
              pageComplete = false;
              actionRequired = true;
            }
            continue;
          } else {
            actionRequired = true;
            pageComplete = false;
            continue;
          }
        } catch (error) {
          rethrowIfFatal(error, options.signal);
          failed.add(page.page);
          pageComplete = false;
          section.warnings.push(`Schema learning or extraction failed: ${message(error)}`);
          stopped = true;
          continue;
        }
      }
      const parsed = parseTablePage(part, template, continuation, headings);
      headings = parsed.headings;
      pageRows.push(...parsed.rows);
      previous = template;
      section.kind = 'table';
      section.templateId = template.id;
      section.templateVersion = template.version;
      section.draft ||= learned.some((t) => t.id === template.id && t.version === template.version);
      section.rows = parsed.rows.length;
      if (section.draft) {
        section.warnings.push('Draft template used for this run only; approval is required before future reuse.');
      }
      if (parsed.unnamedItems.length) reasons.push(`no venue name for items ${parsed.unnamedItems.join(', ')}`);
      if (!parsed.rows.length) {
        pageComplete = false;
        failed.add(page.page);
        reasons.push('no rows');
        section.warnings.push('Table schema matched but no rows were reconstructed; review source layout.');
      }
    }
    reasons.push(...pageReasons(pageRows.filter((r) => r.method.startsWith('table-schema:'))));
    if (reasons.length) {
      actionRequired = true;
      const unique = [...new Set(reasons)];
      pagesNeedingAi.push({ page: page.page, reasons: unique });
      sectionWarnings.push(
        `Page ${page.page} could not be read reliably: ${unique.join('; ')}. Learn its structure or run Full AI extraction (paid).`,
      );
    }
    rows.push(...pageRows);
    if (!pageComplete) previous = undefined;
    lastPage = page.page;
    done++;
  }

  if (!selectedPages.length) {
    actionRequired = true;
    warnings.push(
      'No schedule pages selected. Adjust discovery keywords, choose pages, learn the structure (paid) or run Full AI extraction (paid).',
    );
  }
  const locations = mergeLocations(rows);
  if (locations.some((l) => l.warnings.includes(DUPLICATE_ITEM_WARNING))) {
    actionRequired = true;
    warnings.push('Conflicting duplicate item descriptions need review before adoption.');
  }
  const lowTextPages = pages.filter((p) => p.text.trim().length < LOW_TEXT_LENGTH).map((p) => p.page);
  if (lowTextPages.length) {
    warnings.push(
      `${lowTextPages.length} pages have insufficient native text. Keyword discovery cannot establish coverage of scans; choose pages or run Full AI extraction (paid).`,
    );
  }
  warnings.push(
    ...sections.flatMap((s) => s.warnings.map((w) => `Page ${s.page}, section ${s.section}: ${w}`)),
    ...sectionWarnings,
    ...continuityWarnings(locations),
  );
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
    pagesNeedingAi,
    sections,
    nonTablePages: [...nonTable].sort((a, b) => a - b),
    draftTemplates: [
      ...new Map(
        sections
          .filter((s) => s.draft && s.templateId !== null && s.templateVersion !== null)
          .map((s) => [
            `${s.templateId}@${s.templateVersion}`,
            { templateId: s.templateId!, version: s.templateVersion! },
          ]),
      ).values(),
    ],
    warnings: [...new Set(warnings)],
  };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A cancelled run, a model with no answer, or a failure every later request would repeat, ends the run. */
function rethrowIfFatal(error: unknown, signal: AbortSignal | undefined): void {
  if (signal?.aborted || error instanceof ModelNoResponseError) throw error;
  if (STOPPING_FAILURE.test(message(error))) throw error;
}

/**
 * Why rows read from one page cannot be trusted: a venue name holding another column's text, or item numbers that
 * skip within the page, which means rows were lost.
 */
export function pageReasons(rows: readonly ParsedLocation[]): string[] {
  const reasons: string[] = [];
  const mixed = rows.filter((r) => r.warnings.includes(MIXED_NAME_WARNING)).map((r) => r.item);
  if (mixed.length) reasons.push(`venue names may hold another column's text (items ${mixed.join(', ')})`);
  if (continuityWarnings(rows).length) reasons.push('item numbers skip within the page');
  return reasons;
}

/** A page with no column header of any template and a phrase of a total or summary, such as "Summary of". */
function isSummaryPage(page: PageText, templates: readonly TableTemplate[]): boolean {
  const text = page.text.toLowerCase();
  const headers = templates.flatMap((t) =>
    [t.columns, ...t.layouts.map((l) => l.columns)].flat().flatMap((c) => c.headers),
  );
  return (
    !headers.some((h) => page.items.some((i) => isHeader(i.text, h))) &&
    templates.some((t) => t.excludedRows.some((term) => text.includes(term.toLowerCase())))
  );
}
