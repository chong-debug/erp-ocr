import type { PageText, TextItem } from './pdfText';
import type { TableColumn, TableTemplate } from './tableTemplates';
import { TENDER_CONFIG } from './tenderConfig';

/** A location row read from a tender table; ported from the SAIF OCR PoC `Location`. */
export interface ParsedLocation {
  item: string;
  name: string;
  region: string;
  structureId: string | null;
  pages: number[];
  method: string;
  warnings: string[];
  /** The source text a model quoted for the row; absent for rows parsed by a template. */
  evidenceQuote?: string;
}

export const DUPLICATE_ITEM_WARNING = 'Same tender item has differing extracted descriptions';

const normalized = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

const includes = (text: string, term: string) => normalized(text).includes(normalized(term));

/** Structure identifiers such as `HF12` or `KS034`, with leading zeros removed. */
export function structureIds(s: string): string[] {
  return [
    ...new Set(
      (s.toUpperCase().match(/\b[HKN][FS]\d{2,3}[A-Z]?\b/g) ?? []).map((x) => x.replace(/([A-Z]{2})0+(\d)/, '$1$2')),
    ),
  ];
}

function columnItems(page: PageText, column: TableColumn) {
  return page.items.filter((i) => i.x >= column.left * page.width - 1 && i.x < column.right * page.width);
}

/** How well a page's headers and item numbers fit one column layout; compatible layouts can be parsed. */
function layoutMatch(page: PageText, columns: TableColumn[], itemPattern: string) {
  const found = columns.map((c) => ({
    column: c,
    header: columnItems(page, c).find((i) => c.headers.some((h) => includes(i.text, h))),
  }));
  const required = found.filter((f) => f.column.required);
  const headerScore = required.filter((f) => f.header).length / required.length;
  const name = found.find((f) => f.column.field === 'name')?.header;
  const item = columns.find((c) => c.field === 'item')!;
  const anchors = columnItems(page, item).filter(
    (i) => (!name || i.y > name.y) && new RegExp(itemPattern, 'i').test(i.text.trim().slice(0, 200)),
  );
  const headersAligned = required.filter((f) => f.header).every((f) => !name || Math.abs(f.header!.y - name.y) < 70);
  const optional = found.filter((f) => !f.column.required && f.column.headers.length);
  const optionalScore = optional.length ? optional.filter((f) => f.header).length / optional.length : 1;
  return {
    score: Math.round((headerScore * 0.6 + (anchors.length ? 0.3 : 0) + optionalScore * 0.1) * 1000) / 1000,
    compatible: required.every((f) => f.header) && headersAligned && anchors.length > 0,
  };
}

/** The template's best-fitting layout, with that layout as its columns. */
function bestLayout(page: PageText, template: TableTemplate) {
  return [template.columns, ...template.layouts.map((l) => l.columns)]
    .map((columns, index) => ({ columns, index, ...layoutMatch(page, columns, template.itemPattern) }))
    .sort((a, b) => Number(b.compatible) - Number(a.compatible) || b.score - a.score || a.index - b.index)[0];
}

/**
 * Pick the one template whose layout clearly fits the page. Nothing is picked when no layout is compatible, the best
 * score is too low, or two templates score too close to tell apart.
 */
export function selectTemplate(
  page: PageText,
  templates: readonly TableTemplate[],
): { template?: TableTemplate; warnings: string[] } {
  const [best, runner] = templates
    .map((template) => ({ template, ...bestLayout(page, template) }))
    .filter((m) => m.compatible)
    .sort((a, b) => b.score - a.score || a.template.id.localeCompare(b.template.id));
  const ambiguous = !!best && !!runner && best.score - runner.score < TENDER_CONFIG.tieMargin;
  if (best && best.score >= TENDER_CONFIG.minimumScore && !ambiguous) {
    return { template: { ...best.template, columns: best.columns, layouts: [] }, warnings: [] };
  }
  return {
    template: undefined,
    warnings: [
      ambiguous
        ? 'Template scores are too close; choose a template manually.'
        : 'No template confidently matches the required columns.',
    ],
  };
}

/** Split a page that holds several tables at their name-column headings. */
export function tableSections(page: PageText, templates: readonly TableTemplate[]): PageText[] {
  const headings = page.items
    .filter((i) =>
      templates.some((t) => t.columns.some((c) => c.field === 'name' && c.headers.some((h) => includes(i.text, h)))),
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

/** Rebuild rows from item-column anchors; `continuation` parses a headerless page that continues the previous table. */
export function parseTablePage(page: PageText, template: TableTemplate, continuation = false): ParsedLocation[] {
  const nameColumn = template.columns.find((c) => c.field === 'name')!;
  const itemColumn = template.columns.find((c) => c.field === 'item')!;
  const header = columnItems(page, nameColumn).find((i) => nameColumn.headers.some((h) => includes(i.text, h)));
  if (!header && !continuation) return [];
  if (
    continuation &&
    template.columns.some((c) => c.headers.some((h) => page.items.some((i) => includes(i.text, h))))
  ) {
    return [];
  }
  const anchors = columnItems(page, itemColumn)
    .filter((i) => i.y > (header?.y ?? 0) && new RegExp(template.itemPattern, 'i').test(i.text.trim().slice(0, 200)))
    .sort((a, b) => a.y - b.y);
  const rows: ParsedLocation[] = [];
  for (let j = 0; j < anchors.length; j++) {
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
    const values: Record<string, string> = {};
    for (const c of template.columns.filter((c) => c.field !== 'ignore')) {
      const items = columnItems(page, c).filter(
        (i) =>
          i.y >= top &&
          i.y < bottom &&
          (!c.valuePattern || new RegExp(c.valuePattern, 'i').test(i.text.slice(0, 2000))),
      );
      values[c.field] = c.field === 'item' ? a.text.trim() : ordered(items);
    }
    if (!values.name || template.excludedRows.some((term) => includes(values.name, term))) continue;
    const section = ordered(page.items.filter((i) => i.y < a.y && i.y > (header?.y ?? 0) - 70));
    const region =
      values.region ||
      template.regionRules.find((r) =>
        r.source === 'item' ? values.item.startsWith(r.prefix) : includes(section, r.prefix),
      )?.value ||
      '';
    const warnings: string[] = [];
    const codes = structureIds(values.structureId || '');
    const nameCodes = structureIds(values.name);
    if (codes.length && nameCodes.length && !codes.some((c) => nameCodes.includes(c))) {
      warnings.push('Conflicting structure identifier in tender columns');
    }
    if (continuation)
      warnings.push('Headerless continuation inferred from the preceding page; review column alignment');
    rows.push({
      item: values.item,
      name: values.name,
      region,
      structureId: values.structureId || null,
      pages: [page.page],
      method: `table-schema:${template.id}@${template.version}`,
      warnings,
    });
  }
  return rows;
}

/** Physical pages holding the location schedule: keyword matches, plus headerless pages that continue a table. */
export function discoverTablePages(pages: readonly PageText[], templates: readonly TableTemplate[]): number[] {
  const { keywords, supportingKeywords, excludeKeywords } = TENDER_CONFIG;
  const selected: number[] = [];
  let previous: TableTemplate | undefined;
  for (const page of pages) {
    const has = (terms: readonly string[]) => terms.some((term) => includes(page.text, term));
    const excluded = has(excludeKeywords);
    const matched = has(keywords) && has(supportingKeywords) && !excluded;
    const continuation =
      !matched &&
      !excluded &&
      !!previous?.headerlessContinuation &&
      selected.includes(page.page - 1) &&
      parseTablePage(page, previous, true).length > 0;
    if (matched || continuation) {
      selected.push(page.page);
      previous = selectTemplate(page, templates).template ?? (continuation ? previous : undefined);
    } else {
      previous = undefined;
    }
  }
  return selected;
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
