import type { TableColumn, TableTemplate, TenderConfig, TenderTemplateRanking } from '@erp-ocr/schema';

import type { PageText, TextItem } from './pdfText';
import { EXCLUDED_PAGE_PHRASES, keywordsFor, RATE_PHRASES, SCHEDULE_PHRASES } from './tenderConfig';

/** A location row read from a tender table; ported from the SAIF OCR PoC `Location`. */
export interface ParsedLocation {
  item: string;
  name: string;
  region: string;
  structureId: string | null;
  /** saferp's department (from its column or a section heading) and category (from a heading); null when absent. */
  department: string | null;
  category: string | null;
  pages: number[];
  method: string;
  warnings: string[];
  /** The source text a model quoted for the row; absent for rows parsed by a template. */
  evidenceQuote?: string;
  /** Address, Recipients, CC and team cells as printed; only templates with these columns read them. */
  cells?: LocationCells;
}

/** The printed cells of the location columns that only templates read. */
export type LocationCells = Partial<Record<(typeof CELL_FIELDS)[number], string>>;

const CELL_FIELDS = ['address', 'mailTo', 'mailCc', 'defaultInspectionTeam', 'defaultEmergencyCallTeam'] as const;

export const DUPLICATE_ITEM_WARNING = 'Same tender item has differing extracted descriptions';

const normalized = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

const includes = (text: string, term: string) => normalized(text).includes(normalized(term));

/**
 * Whether a text item is a column header: it is the header text or starts with it. Containing it is not enough, so
 * a section heading such as "Hong Kong Region" is not taken for the `Region` header.
 */
export const isHeader = (text: string, term: string) => {
  const [t, h] = [normalized(text), normalized(term)];
  return t === h || t.startsWith(`${h} `);
};

export const MIXED_NAME_WARNING = 'Venue name repeats a structure number; it may hold text from another column';

const structureCodes = (s: string) =>
  (s.toUpperCase().match(/\b[HKN][FS]\d{2,3}[A-Z]?\b/g) ?? []).map((x) => x.replace(/([A-Z]{2})0+(\d)/, '$1$2'));

/** Structure identifiers such as `HF12` or `KS034`, with leading zeros removed. */
export function structureIds(s: string): string[] {
  return [...new Set(structureCodes(s))];
}

function columnItems(page: PageText, column: TableColumn) {
  return page.items.filter((i) => i.x >= column.left * page.width - 1 && i.x < column.right * page.width);
}

/** The printed lines of a page: text items on one baseline, left to right, top to bottom. */
function lines(items: readonly TextItem[]): TextItem[][] {
  const out: TextItem[][] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = out.at(-1);
    if (line && Math.abs(line[0].y - item.y) < 3) line.push(item);
    else out.push([item]);
  }
  return out.map((line) => line.sort((a, b) => a.x - b.x));
}

/** How well a page's headers and item numbers fit one column layout; compatible layouts can be parsed. */
function layoutMatch(page: PageText, columns: readonly TableColumn[], itemPattern: string) {
  const found = columns.map((c) => ({
    column: c,
    header: columnItems(page, c).find((i) => c.headers.some((h) => isHeader(i.text, h))),
  }));
  const missing = found
    .filter((f) => f.column.required && !f.header)
    .map((f) => f.column.headers.join(' / ') || f.column.field);
  const required = found.filter((f) => f.column.required);
  const headerScore = required.filter((f) => f.header).length / required.length;
  const name = found.find((f) => f.column.field === 'contractualName')?.header;
  const item = columns.find((c) => c.field === 'contractualCode')!;
  const anchors = columnItems(page, item).filter(
    (i) => (!name || i.y > name.y) && new RegExp(itemPattern, 'i').test(i.text.trim().slice(0, 200)),
  );
  const headersAligned = required.filter((f) => f.header).every((f) => !name || Math.abs(f.header!.y - name.y) < 70);
  const optional = found.filter((f) => !f.column.required && f.column.headers.length);
  const optionalScore = optional.length ? optional.filter((f) => f.header).length / optional.length : 1;
  return {
    score: Math.round((headerScore * 0.6 + (anchors.length ? 0.3 : 0) + optionalScore * 0.1) * 1000) / 1000,
    compatible: !missing.length && headersAligned && anchors.length > 0,
    reasons: [
      ...found.flatMap((f) => (f.header ? [`Header: ${f.header.text}`] : [])),
      `${anchors.length} compatible item anchors`,
      ...missing.map((h) => `Missing required column: ${h}`),
      ...(headersAligned ? [] : ['Required headers are not in the same table band']),
    ],
  };
}

/** The template's best-fitting layout, with that layout as its only columns, and how well it fits. */
export function templateMatch(page: PageText, template: TableTemplate) {
  const best = [template.columns, ...template.layouts.map((l) => l.columns)]
    .map((columns, index) => ({ columns, index, ...layoutMatch(page, columns, template.itemPattern) }))
    .sort((a, b) => Number(b.compatible) - Number(a.compatible) || b.score - a.score || a.index - b.index)[0];
  const ranking: TenderTemplateRanking = {
    templateId: template.id,
    version: template.version,
    score: best.score,
    compatible: best.compatible,
    reasons: best.reasons,
  };
  return { template: { ...template, columns: best.columns, layouts: [] }, ranking };
}

/**
 * The templates with their column headers taken from the keyword list: a column of a location field matches the
 * keywords pointing to that field. A column that is not read (`ignore`) keeps its own headers, since those tell the
 * templates apart, as "Quantity" and "Unit Rate" do.
 */
export function applyKeywords(
  templates: readonly TableTemplate[],
  keywords: TenderConfig['keywords'],
): TableTemplate[] {
  const withKeywords = (columns: readonly TableColumn[]) =>
    columns.map((c) => (c.field === null ? c : { ...c, headers: keywordsFor(keywords, c.field) }));
  return templates.map((t) => ({
    ...t,
    columns: withKeywords(t.columns),
    layouts: t.layouts.map((l) => ({ ...l, columns: withKeywords(l.columns) })),
  }));
}

/** How well each template fits a page, best first. */
export function rankTemplates(page: PageText, templates: readonly TableTemplate[]): TenderTemplateRanking[] {
  return templates
    .map((t) => templateMatch(page, t).ranking)
    .sort((a, b) => b.score - a.score || a.templateId.localeCompare(b.templateId));
}

/** What `selectTemplate` needs of the tender settings. */
export type TemplateSelection = Pick<TenderConfig, 'minimumScore' | 'tieMargin'>;

/**
 * Pick the one template whose layout clearly fits the page, as the PoC's `auto` mode does: nothing is picked when no
 * layout is compatible, the best score is too low, or two templates score too close to tell apart. The PoC's `manual`
 * mode, one chosen template, is not offered.
 */
export function selectTemplate(
  page: PageText,
  templates: readonly TableTemplate[],
  config: TemplateSelection,
): { template?: TableTemplate; rankings: TenderTemplateRanking[]; warnings: string[] } {
  const rankings = rankTemplates(page, templates);
  const resolved = (id: string) => {
    const template = templates.find((t) => t.id === id);
    return template && templateMatch(page, template).template;
  };
  const [best, runner] = rankings.filter((r) => r.compatible);
  const ambiguous = !!best && !!runner && best.score - runner.score < config.tieMargin;
  if (best && best.score >= config.minimumScore && !ambiguous) {
    return { template: resolved(best.templateId), rankings, warnings: [] };
  }
  return {
    rankings,
    warnings: [
      ambiguous
        ? 'Template scores are too close; choose a template manually.'
        : 'No approved template confidently matches the required columns.',
    ],
  };
}

/** Split a page that holds several tables at their name-column headings. */
export function tableSections(page: PageText, templates: readonly TableTemplate[]): PageText[] {
  const headings = page.items
    .filter((i) =>
      templates.some((t) =>
        t.columns.some((c) => c.field === 'contractualName' && c.headers.some((h) => isHeader(i.text, h))),
      ),
    )
    .sort((a, b) => a.y - b.y);
  const ys = headings.map((h) => h.y).filter((y, i, all) => !i || y - all[i - 1] > 70);
  if (ys.length < 2) return [page];
  return ys.map((y, i) => {
    const items = page.items.filter(
      (item) => item.y >= (i ? y - 65 : 0) && item.y < (ys[i + 1] === undefined ? page.height : ys[i + 1] - 65),
    );
    return { ...page, items, text: items.map((item) => item.text).join(' ') };
  });
}

const ordered = (items: TextItem[]) =>
  items
    .sort((a, b) => (Math.abs(a.y - b.y) < 2 ? a.x - b.x : a.y - b.y))
    .map((i) => i.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Section headings in force, carried from one page to the next. */
export interface TableHeadings {
  department: string | null;
  category: string | null;
  region: string | null;
  /** The page that printed the region heading. */
  regionPage: number | null;
}

export const NO_HEADINGS: TableHeadings = { department: null, category: null, region: null, regionPage: null };

export interface TablePage {
  rows: ParsedLocation[];
  /** The headings in force after the page, for the page after it. */
  headings: TableHeadings;
  /** Item numbers whose row had no venue name, so no location was made for them. */
  unnamedItems: string[];
}

/**
 * Rebuild rows from item-column anchors; `continuation` parses a headerless page that continues the previous table.
 * Section headings (`headingRules`) printed above a row set its department, category and region, starting from the
 * `headings` the previous page left; heading text is kept out of the row values.
 */
export function parseTablePage(
  page: PageText,
  template: TableTemplate,
  continuation = false,
  headings: TableHeadings = NO_HEADINGS,
): TablePage {
  const none: TablePage = { rows: [], headings, unnamedItems: [] };
  const nameColumn = template.columns.find((c) => c.field === 'contractualName')!;
  const itemColumn = template.columns.find((c) => c.field === 'contractualCode')!;
  const header = columnItems(page, nameColumn).find((i) => nameColumn.headers.some((h) => isHeader(i.text, h)));
  if (!header && !continuation) return none;
  if (
    continuation &&
    template.columns.some((c) => c.headers.some((h) => page.items.some((i) => isHeader(i.text, h))))
  ) {
    return none;
  }
  const anchors = columnItems(page, itemColumn)
    .filter((i) => i.y > (header?.y ?? 0) && new RegExp(template.itemPattern, 'i').test(i.text.trim().slice(0, 200)))
    .sort((a, b) => a.y - b.y);
  const band = (j: number) => {
    const a = anchors[j];
    const prev = anchors[j - 1];
    const next = anchors[j + 1];
    const top =
      template.rowAlignment === 'top'
        ? a.y - a.height
        : prev
          ? (prev.y + a.y) / 2
          : a.y - Math.min(template.edgePadding, next ? (next.y - a.y) / 2 : template.edgePadding);
    const bottom =
      template.rowAlignment === 'top'
        ? next
          ? next.y - next.height
          : a.y + template.edgePadding * 2
        : next
          ? (next.y + a.y) / 2
          : a.y + Math.min(template.edgePadding, prev ? (a.y - prev.y) / 2 : template.edgePadding);
    return { top, bottom };
  };
  const found = sectionHeadings(page, template, anchors, header?.y ?? anchors[0]?.y, anchors.length ? band(0).top : 0);
  const inHeading = new Set(found.flatMap((h) => h.items));
  let current = headings;
  let next = 0;
  const rows: ParsedLocation[] = [];
  const unnamedItems: string[] = [];
  for (let j = 0; j < anchors.length; j++) {
    const a = anchors[j];
    for (; next < found.length && found[next].y < a.y; next++) current = applyHeading(current, found[next], page.page);
    const { top, bottom } = band(j);
    const values: Record<string, string> = {};
    for (const c of template.columns) {
      if (c.field === null) continue;
      const items = columnItems(page, c).filter(
        (i) =>
          i.y >= top &&
          i.y < bottom &&
          !inHeading.has(i) &&
          (!c.valuePattern || new RegExp(c.valuePattern, 'i').test(i.text.slice(0, 2000))),
      );
      values[c.field] = c.field === 'contractualCode' ? a.text.trim() : ordered(items);
    }
    if (!values.contractualName) {
      unnamedItems.push(values.contractualCode);
      continue;
    }
    if (template.excludedRows.some((term) => includes(values.contractualName, term))) continue;
    const section = ordered(page.items.filter((i) => i.y < a.y && i.y > (header?.y ?? 0) - 70));
    const ruled = template.regionRules.find((r) =>
      r.source === 'contractualCode' ? values.contractualCode.startsWith(r.prefix) : includes(section, r.prefix),
    )?.value;
    const region = values.region || ruled || current.region || '';
    const warnings: string[] = [];
    const nameCodes = structureCodes(values.contractualName);
    if (new Set(nameCodes).size < nameCodes.length) warnings.push(MIXED_NAME_WARNING);
    if (!values.region && !ruled && current.region && current.regionPage !== page.page) {
      warnings.push(`Region taken from the heading on page ${current.regionPage}`);
    }
    if (continuation)
      warnings.push('Headerless continuation inferred from the preceding page; review column alignment');
    rows.push({
      item: values.contractualCode,
      name: values.contractualName,
      region,
      // Templates read only location fields; a structure number comes from Full AI extraction.
      structureId: null,
      // A printed department column comes before a department heading.
      department: values.department || current.department,
      category: current.category,
      pages: [page.page],
      method: `table-schema:${template.id}@${template.version}`,
      warnings,
      ...cellsOf(values),
    });
  }
  // Headings below the last row, such as a region heading at the foot of the page, apply to the next page.
  for (; next < found.length; next++) current = applyHeading(current, found[next], page.page);
  return { rows, headings: current, unnamedItems };
}

function cellsOf(values: Readonly<Record<string, string>>): Pick<ParsedLocation, 'cells'> {
  const cells: LocationCells = {};
  for (const field of CELL_FIELDS) if (values[field]) cells[field] = values[field];
  return Object.keys(cells).length ? { cells } : {};
}

interface SectionHeading {
  field: TableTemplate['headingRules'][number]['field'];
  value: string;
  y: number;
  items: TextItem[];
}

/**
 * The section headings of a page, top to bottom: lines without an item number that match one of the template's
 * `headingRules`. `bodyTop` is where the table body starts (the name header, or the first row of a headerless page);
 * `firstRowTop` is the top of the first row. See `TableTemplate.headingRules` for where each field may be printed.
 */
function sectionHeadings(
  page: PageText,
  template: TableTemplate,
  anchors: readonly TextItem[],
  bodyTop: number | undefined,
  firstRowTop: number,
): SectionHeading[] {
  if (!template.headingRules.length || bodyTop === undefined) return [];
  const anchored = new Set(anchors);
  const itemColumn = template.columns.find((c) => c.field === 'contractualCode')!;
  const nameColumn = template.columns.find((c) => c.field === 'contractualName')!;
  const headers = template.columns.flatMap((c) => c.headers);
  return lines(page.items).flatMap((line) => {
    if (line.some((i) => anchored.has(i) || headers.some((h) => isHeader(i.text, h)))) return [];
    const text = line
      .map((i) => i.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const { x, y } = line[0];
    const inBody = y > bodyTop && x < nameColumn.right * page.width;
    // Venue names may start a little inside the item column's bounds, so the item column ends where names begin.
    const inItemColumn = x < Math.min(itemColumn.right, nameColumn.left) * page.width - 1;
    const atHeading = inBody && (y < firstRowTop || inItemColumn);
    for (const rule of template.headingRules) {
      if (rule.field === 'category' && !atHeading) continue;
      const match = new RegExp(rule.pattern).exec(text);
      if (match) return [{ field: rule.field, value: (match[1] ?? match[0]).trim(), y, items: line }];
    }
    return [];
  });
}

function applyHeading(headings: TableHeadings, heading: SectionHeading, page: number): TableHeadings {
  switch (heading.field) {
    case 'department':
      return { ...headings, department: heading.value, category: null };
    case 'category':
      return { ...headings, category: heading.value };
    case 'region':
      return { ...headings, region: heading.value, regionPage: page };
  }
}

/** A page keyword discovery looked at: why it was or was not selected, and how the templates fit it. */
export interface DiscoveryPage {
  page: number;
  selected: boolean;
  reason: string;
  matchedKeywords: string[];
  supportingKeywords: string[];
  excludedKeywords: string[];
  rankings: TenderTemplateRanking[];
}

/**
 * Pages that show a location table, or continue a selected page's table without headers; ported from the PoC. A page
 * is selected when it has a contractual-name keyword or a schedule phrase, a rate phrase (such as "Unit Rate"), and no
 * excluded phrase, or when it continues the table of the page before. With the
 * built-in keywords this is the PoC's discovery.
 */
export function discoverPages(
  pages: readonly PageText[],
  templates: readonly TableTemplate[],
  config: TenderConfig,
): DiscoveryPage[] {
  const found: DiscoveryPage[] = [];
  const selected = new Set<number>();
  let previous: TableTemplate | undefined;
  for (const page of pages) {
    const matching = (terms: readonly string[]) => terms.filter((term) => includes(page.text, term));
    const keywords = matching([...keywordsFor(config.keywords, 'contractualName'), ...SCHEDULE_PHRASES]);
    const support = matching(RATE_PHRASES);
    const excluded = matching(EXCLUDED_PAGE_PHRASES);
    let choose = keywords.length > 0 && support.length > 0 && !excluded.length;
    let reason = choose
      ? 'Matched discovery keywords'
      : excluded.length
        ? 'Excluded by configured keyword'
        : 'Insufficient discovery keyword matches';
    if (
      !choose &&
      !excluded.length &&
      !!previous?.headerlessContinuation &&
      selected.has(page.page - 1) &&
      parseTablePage(page, previous, true).rows.length > 0
    ) {
      choose = true;
      reason = 'Continuation with compatible item column';
    }
    if (keywords.length || choose) {
      found.push({
        page: page.page,
        selected: choose,
        reason,
        matchedKeywords: keywords,
        supportingKeywords: support,
        excludedKeywords: excluded,
        rankings: rankTemplates(page, templates),
      });
    }
    if (choose) {
      selected.add(page.page);
      previous =
        selectTemplate(page, templates, config).template ?? (reason.startsWith('Continuation') ? previous : undefined);
    } else {
      previous = undefined;
    }
  }
  return found;
}

/** Physical pages holding the location schedule, as `discoverPages` selects them. */
export function discoverTablePages(
  pages: readonly PageText[],
  templates: readonly TableTemplate[],
  config: TenderConfig,
): number[] {
  return discoverPages(pages, templates, config)
    .filter((p) => p.selected)
    .map((p) => p.page);
}

/** Combine rows of the same item, keeping every page and warning. */
export function mergeLocations(rows: readonly ParsedLocation[]): ParsedLocation[] {
  const byItem = new Map<string, ParsedLocation>();
  for (const row of rows) {
    const old = byItem.get(row.item);
    if (!old) {
      byItem.set(row.item, { ...row, pages: [...row.pages], warnings: [...row.warnings] });
      continue;
    }
    old.pages = [...new Set([...old.pages, ...row.pages])];
    old.warnings.push(...row.warnings);
    if (old.name !== row.name) old.warnings.push(DUPLICATE_ITEM_WARNING);
    old.warnings = [...new Set(old.warnings)];
  }
  return [...byItem.values()];
}

/** Warn when numbered items skip values, which suggests a missed page. */
export function continuityWarnings(locations: readonly ParsedLocation[]): string[] {
  const groups = new Map<string, Set<number>>();
  const warnings: string[] = [];
  for (const location of locations) {
    const match = /^(.*?)(\d+)$/.exec(location.item);
    if (!match) continue;
    const set = groups.get(match[1]) ?? new Set<number>();
    set.add(Number(match[2]));
    groups.set(match[1], set);
  }
  for (const [prefix, values] of groups) {
    const ns = [...values].sort((a, b) => a - b);
    for (let i = 1; i < ns.length; i++) {
      if (ns[i] > ns[i - 1] + 1) {
        warnings.push(`Item sequence gap: ${prefix}${ns[i - 1]} to ${prefix}${ns[i]}; check source coverage`);
      }
    }
  }
  return warnings;
}
