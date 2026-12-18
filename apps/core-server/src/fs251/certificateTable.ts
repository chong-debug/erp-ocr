import type {
  Fs251CertificateParts,
  Fs251Part1Row,
  Fs251Part2Row,
  Fs251Part3Row,
  Fs251TableStatus,
} from '@erp-ocr/schema';

import type { OcrBox, OcrLine, OcrWord } from './formFields';
import { parsePrintedDate } from './siteFields';
import { type Area, type GrayImage, horizontalLines, inkRatio, type RuledLine, verticalLines } from './tableGrid';

/**
 * The Part 1–3 tables of an FS251 certificate page, read cell by cell. Each Part is found by its printed title, its
 * columns by their printed headings between the ruled lines of its heading row, and its rows by the ruled lines below.
 * Matching columns by heading rather than position reads both known layouts: the 2012 e-form and the Rev 1/2025 form,
 * which add a notification column to Parts 2 and 3. Pure apart from `readCell`, the OCR of one cell.
 */

/** What a cell holds, so it is read with the matching OCR settings. */
export type CellKind = 'code' | 'date' | 'text';

export interface CellText {
  text: string;
  confidence: number;
}

export type ReadCell = (area: Area, kind: CellKind) => Promise<CellText>;

type Part1Field = keyof Fs251Part1Row;
type Part2Field = keyof Fs251Part2Row;
type Part3Field = Exclude<keyof Fs251Part3Row, 'majorDefect'>;
type Field = Part1Field | Part2Field | Part3Field;

/** Each Part's columns in printed order, per layout: the 2012 e-form first, then Rev 1/2025. */
const LAYOUTS: Record<1 | 2 | 3, readonly (readonly Field[])[]> = {
  1: [['code', 'type', 'installationLocation', 'condition', 'completionDate', 'dueDate']],
  2: [
    ['code', 'type', 'installationLocation', 'natureOfWork', 'condition', 'completionDate'],
    ['code', 'type', 'installationLocation', 'natureOfWork', 'condition', 'completionDate', 'notificationReference'],
  ],
  3: [
    ['code', 'type', 'installationLocation', 'description', 'comment'],
    ['code', 'type', 'installationLocation', 'description', 'comment', 'notificationReference'],
  ],
};

/** A column's field from its printed heading, in an order that settles overlaps ("Major Defect" in a notification). */
const HEADINGS: readonly [RegExp, Field][] = [
  [/notification|fsdserial|shutdown/, 'notificationReference'],
  [/natureof|workcarried|carriedout/, 'natureOfWork'],
  [/commentondefect/, 'comment'],
  [/defect/, 'description'],
  [/condition/, 'condition'],
  [/completion/, 'completionDate'],
  [/due/, 'dueDate'],
  [/location/, 'installationLocation'],
  [/typeof|fsi/, 'type'],
  [/code|135/, 'code'],
];

const KIND: Partial<Record<Field, CellKind>> = { code: 'code', completionDate: 'date', dueDate: 'date' };

/**
 * A cell is judged blank this far inside its ruled lines, clear of their ink; it is read from just inside them, as
 * some forms print a value against a line, and `readCell` clears what is left of the lines.
 */
const BLANK_INSET = 10;
const READ_INSET = 3;

const inset = (area: Area, by: number): Area => ({
  x0: area.x0 + by,
  x1: area.x1 - by,
  y0: area.y0 + by,
  y1: area.y1 - by,
});
/** A cell whose share of ink is below this is blank. */
const BLANK_INK = 0.006;
/** Below this share of ink, a cell read as a mark or two with low confidence is dust on the scan, not writing. */
const DUST_INK = 0.015;
/** A Part 1–3 code is a number from 1 to 35. */
const MAX_CODE = 35;
/** A cell read below this confidence is named in a warning. */
export const MIN_CELL_CONFIDENCE = 70;

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const centreX = (b: OcrBox) => (b.x0 + b.x1) / 2;

export interface PartTitle {
  part: 1 | 2 | 3;
  box: OcrBox;
}

/** The printed "Part 1", "Part 2" and "Part 3" titles, top to bottom; a title read twice counts once. */
export function partTitles(lines: readonly OcrLine[], pageWidth: number): PartTitle[] {
  const found: PartTitle[] = [];
  for (const line of lines) {
    const words = line.words.filter((w) => w.text.trim());
    words.forEach((word, i) => {
      const own = letters(word.text);
      const next = words[i + 1];
      const digit = own.startsWith('part') ? own.slice(4) || (next ? letters(next.text) : '') : '';
      const part = /^[1l]$/.test(digit) ? 1 : digit === '2' ? 2 : digit === '3' ? 3 : null;
      if (!part || word.bbox.x0 > pageWidth * 0.5 || found.some((t) => t.part === part)) return;
      found.push({ part, box: own.length > 4 || !next ? word.bbox : union([word.bbox, next.bbox]) });
    });
  }
  return found.sort((a, b) => a.box.y0 - b.box.y0);
}

const union = (boxes: readonly OcrBox[]): OcrBox => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});

/** The first word of each "Type of FSI" heading. */
function typeOfFsi(lines: readonly OcrLine[]): OcrWord[] {
  return lines.flatMap((line) => {
    const words = line.words.filter((w) => w.text.trim());
    return words.filter(
      (w, i) =>
        letters(w.text) === 'type' &&
        letters(words[i + 1]?.text ?? '') === 'of' &&
        letters(words[i + 2]?.text ?? '').startsWith('fsi'),
    );
  });
}

/** A Part's table: its columns left to right and its rows top to bottom, as areas of the page. */
export interface TableLayout {
  part: 1 | 2 | 3;
  columns: { field: Field | null; x0: number; x1: number }[];
  rows: { y0: number; y1: number }[];
  /** Why the table could not be laid out; set when it has no columns. */
  problem?: string;
}

/** The columns' fields: by heading, then for headings not read, by printed order when the column count fits. */
export function columnFields(part: 1 | 2 | 3, headings: readonly string[]): (Field | null)[] {
  const layout = LAYOUTS[part].find((fields) => fields.length === headings.length);
  const byHeading = headings.map((text) => {
    const field = HEADINGS.find(([pattern]) => pattern.test(letters(text)))?.[1] ?? null;
    return field && LAYOUTS[part].some((fields) => fields.includes(field)) ? field : null;
  });
  // A heading read as another column's (a garbled "Comment on Defects" read as "Defects") gives way to the order.
  return byHeading.map((field, i) => {
    const repeated = field !== null && byHeading.indexOf(field) !== i;
    return (repeated ? null : field) ?? layout?.[i] ?? null;
  });
}

/**
 * Lay out each Part's table on the page. A Part's heading row is the ruled row holding its "Code" heading; its rows
 * are the ruled rows below while the table's left border continues, up to the next Part's title.
 */
export function layoutTables(lines: readonly OcrLine[], image: GrayImage): TableLayout[] {
  const words = lines.flatMap((line) => line.words.filter((w) => w.text.trim()));
  const tall = words.filter((w) => w.confidence >= 80).map((w) => w.bbox.y1 - w.bbox.y0);
  const lineHeight = tall.length ? tall.sort((a, b) => a - b)[Math.floor(tall.length / 2)]! : 30;
  const titles = partTitles(lines, image.width);
  const ruled = horizontalLines(image, image.width * 0.3);
  return titles.map((title, index) => {
    const end = titles[index + 1]?.box.y0 ?? image.height;
    const failed = (problem: string): TableLayout => ({ part: title.part, columns: [], rows: [], problem });
    const inPart = (w: OcrWord) => w.bbox.y0 > title.box.y0 - lineHeight && w.bbox.y1 < end;
    // "Code" starts the heading row; where it is not read, as beside Chinese labels, "Type of FSI" is.
    const code =
      words.find((w) => letters(w.text) === 'code' && inPart(w) && w.bbox.x0 < image.width * 0.25) ??
      typeOfFsi(lines).find(inPart);
    // Without either, the heading row is the first ruled row below the title.
    const anchor = code?.bbox ?? title.box;
    const spans = (line: RuledLine) => line.from <= anchor.x0 && line.to >= anchor.x1;
    let top = code ? ruled.filter((line) => line.at < anchor.y0 && spans(line)).at(-1) : undefined;
    let bottom = code ? ruled.find((line) => line.at > anchor.y1 && spans(line)) : undefined;
    if (!code) {
      const below = ruled.filter((line) => line.at > anchor.y1 && line.at < end && spans(line));
      top = below[0];
      bottom = top && below.find((line) => line.at > top!.at + lineHeight * 1.5);
    }
    if (!top || !bottom) return failed('Heading row not found');
    const width = bottom.to - bottom.from;
    const fullWidth = (line: RuledLine) => line.to - line.from >= width * 0.6 && spans(line);

    // Columns: the vertical lines across the heading row.
    const headingArea: Area = { x0: bottom.from - 6, x1: bottom.to + 7, y0: top.at + 4, y1: bottom.at - 3 };
    const edges = verticalLines(image, (headingArea.y1 - headingArea.y0) * 0.6, headingArea).map((line) => line.at);
    if (!edges.length || edges[0]! - bottom.from > lineHeight) edges.unshift(bottom.from);
    if (bottom.to - edges.at(-1)! > lineHeight) edges.push(bottom.to);
    const spansOf = edges.slice(1).map((x1, i) => ({ x0: edges[i]!, x1 }));
    const columns = spansOf.filter((c) => c.x1 - c.x0 > lineHeight);
    const headings = columns.map((c) =>
      words
        .filter((w) => w.bbox.y0 > top.at && w.bbox.y1 < bottom.at && centreX(w.bbox) > c.x0 && centreX(w.bbox) < c.x1)
        .map((w) => w.text)
        .join(' '),
    );
    const fields = columnFields(title.part, headings);

    // Rows: ruled rows below the heading while the left border runs down the row.
    const left = columns[0]?.x0 ?? bottom.from;
    const rows: TableLayout['rows'] = [];
    let previous = bottom;
    for (const line of ruled.filter((l) => l.at > bottom.at && l.at < end && fullWidth(l))) {
      const height = line.at - previous.at;
      if (height < lineHeight * 0.8) continue;
      const border = verticalLines(image, height * 0.8, {
        x0: left - 6,
        x1: left + 7,
        y0: previous.at,
        y1: line.at + 1,
      });
      if (!border.length || height > lineHeight * 14) break;
      rows.push({ y0: previous.at, y1: line.at });
      previous = line;
    }
    return { part: title.part, columns: columns.map((c, i) => ({ field: fields[i] ?? null, ...c })), rows };
  });
}

/** The printed text of a cell, tidied: lines joined, box borders and stray marks at the ends removed. */
const tidy = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/^[\s|[\]{}_—-]+|[\s|[\]{}_—-]+$/g, '')
    .trim();

/** A code as printed, or null; codes outside 1–35 are kept for review. */
function codeOf(text: string): string | null {
  const digits = text.replace(/[^0-9]/g, '');
  return digits || null;
}

/** Floors as printed: OCR reads the slash of `G/F` or `R/F` as an `I` ("GIF"), which no floor is written with. */
export const floorsOf = (text: string) => text.replace(/\b([GRBMLU]|\d{1,2}|UR|LG|UG)IF\b/g, '$1/F');

/** A date as printed, without spaces; null when blank. */
const dateOf = (text: string) => text.replace(/\s+/g, '') || null;

export interface ReadTables {
  parts: Fs251CertificateParts;
  warnings: string[];
}

const PART_NAMES = { 1: 'Part 1', 2: 'Part 2', 3: 'Part 3' } as const;
const FIELD_NAMES: Record<Field, string> = {
  code: 'code',
  type: 'type of FSI',
  installationLocation: 'location',
  condition: 'comment on condition',
  completionDate: 'completion date',
  dueDate: 'due date',
  natureOfWork: 'nature of work',
  notificationReference: 'notification number',
  description: 'defect',
  comment: 'comment on defects',
};

/** One year less a day after a date, the FS251 due date rule. */
function dueAfter(completion: Date): Date {
  const due = new Date(completion);
  due.setUTCFullYear(due.getUTCFullYear() + 1);
  due.setUTCDate(due.getUTCDate() - 1);
  return due;
}

/** Read every non-blank cell of the laid-out tables and check the values. */
export async function readTables(
  layouts: readonly TableLayout[],
  image: GrayImage,
  readCell: ReadCell,
): Promise<ReadTables> {
  const warnings: string[] = [];
  const empty = { status: 'not_on_form' as const, rows: [] };
  const parts: Fs251CertificateParts = { part1AnnualInspection: empty, part2Works: empty, part3Defects: empty };
  for (const layout of layouts) {
    const name = PART_NAMES[layout.part];
    if (!layout.columns.length) {
      warnings.push(`${name} table not read: ${layout.problem ?? 'no columns'}; review source image`);
      setPart(parts, layout.part, { status: 'unreadable', rows: [] });
      continue;
    }
    let status: Fs251TableStatus = 'complete';
    const rows: Record<string, string | null>[] = [];
    const rowWarnings: string[] = [];
    for (const row of layout.rows) {
      const values: Record<string, string | null> = {};
      const unsure: Field[] = [];
      for (const column of layout.columns) {
        if (!column.field) continue;
        const cellArea = { x0: column.x0, x1: column.x1, y0: row.y0, y1: row.y1 };
        const inner = inset(cellArea, BLANK_INSET);
        values[column.field] = null;
        if (inkRatio(image, inner) < BLANK_INK) continue;
        const kind = KIND[column.field] ?? 'text';
        const cell = await readCell(inset(cellArea, READ_INSET), kind);
        const text = tidy(cell.text);
        const dust = cell.confidence < 50 && text.replace(/[^\p{L}\p{N}]/gu, '').length < 3;
        if (dust && inkRatio(image, inner) < DUST_INK) continue;
        values[column.field] =
          kind === 'code'
            ? codeOf(text)
            : kind === 'date'
              ? dateOf(text)
              : (column.field === 'installationLocation' ? floorsOf(text) : text) || null;
        if (cell.confidence < MIN_CELL_CONFIDENCE || !values[column.field]) unsure.push(column.field);
      }
      // A row with nothing read is marks on the scan, not a row.
      if (Object.values(values).every((value) => value === null)) continue;
      rows.push(values);
      const label = `${name} row ${rows.length}`;
      rowWarnings.push(...unsure.map((field) => `${label} ${FIELD_NAMES[field]} not confidently read; review`));
      rowWarnings.push(...checkRow(values, label));
    }
    if (rowWarnings.length) status = 'partial';
    warnings.push(...rowWarnings);
    setPart(parts, layout.part, { status, rows });
  }
  return { parts, warnings };
}

/** Problems with a row's code and dates. */
function checkRow(row: Record<string, string | null>, label: string): string[] {
  const problems: string[] = [];
  const code = row['code'];
  if (code && !(Number(code) >= 1 && Number(code) <= MAX_CODE))
    problems.push(`${label} code ${code} is not 1–35; review`);
  const completion = row['completionDate'] ? parsePrintedDate(row['completionDate']) : null;
  if (row['completionDate'] && !completion) problems.push(`${label} completion date is not a date; review`);
  if (row['dueDate']) {
    const due = parsePrintedDate(row['dueDate']);
    if (!due) problems.push(`${label} due date is not a date; review`);
    else if (completion && due.getTime() !== dueAfter(completion).getTime()) {
      problems.push(`${label} due date does not follow its completion date; review`);
    }
  }
  return problems;
}

const text = (row: Record<string, string | null>, field: Field) => row[field] ?? null;

function setPart(
  parts: Fs251CertificateParts,
  part: 1 | 2 | 3,
  table: { status: Fs251TableStatus; rows: Record<string, string | null>[] },
) {
  const installation = (row: Record<string, string | null>) => ({
    code: text(row, 'code'),
    type: text(row, 'type'),
    installationLocation: text(row, 'installationLocation'),
  });
  if (part === 1) {
    parts.part1AnnualInspection = {
      status: table.status,
      rows: table.rows.map((row) => ({
        ...installation(row),
        condition: text(row, 'condition'),
        completionDate: text(row, 'completionDate'),
        dueDate: text(row, 'dueDate'),
      })),
    };
  } else if (part === 2) {
    parts.part2Works = {
      status: table.status,
      rows: table.rows.map((row) => ({
        ...installation(row),
        natureOfWork: text(row, 'natureOfWork'),
        condition: text(row, 'condition'),
        completionDate: text(row, 'completionDate'),
        notificationReference: text(row, 'notificationReference'),
      })),
    };
  } else {
    parts.part3Defects = {
      status: table.status,
      rows: table.rows.map((row) => {
        const description = text(row, 'description');
        return {
          ...installation(row),
          description: description?.replace(/^\*\s*/, '') || null,
          majorDefect: description ? description.startsWith('*') : null,
          comment: text(row, 'comment'),
          notificationReference: text(row, 'notificationReference'),
        };
      }),
    };
  }
}
