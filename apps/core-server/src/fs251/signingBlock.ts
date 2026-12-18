import type { CellKind } from './certificateTable';
import type { OcrBox, OcrLine } from './formFields';
import { type Area, type GrayImage, horizontalLines, type RuledLine } from './tableGrid';

/**
 * Where an FS251 certificate prints the contractor and signing values: in the ruled box right of each printed label,
 * in the signing block at the foot of the page. Both known layouts are covered: the 2012 e-form ("FSD/RC No.",
 * "Company Name", "Date", "Name") and Rev 1/2025 ("Registration No.", "Name of Registered Fire Service Installation
 * Contractor", "Date", "Name of Authorized Signatory"). Pure: the values are then read as cells.
 */

export type SigningField = 'registration' | 'contractor' | 'date' | 'signatory';

export interface SigningArea {
  field: SigningField;
  area: Area;
  kind: CellKind;
}

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Each label as its words' letters run together, loosely: OCR garbles these labels among Chinese text and boxes
 * ("Compr Name:" for "Company Name:"). A one-word "Name" or "Date" counts only in the block's right half.
 */
const LABELS: Record<SigningField, readonly RegExp[]> = {
  registration: [/^registrationno$/, /^fsdrcno$/],
  contractor: [/^nameofregistered/, /^comp[a-z]{0,4}name$/],
  date: [/^date$/],
  signatory: [/^nameofauthori[sz]ed/, /^name$/],
};

/** A printed date, day first. */
const DATE = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/;

/** Where each value of the signing block lies, for the labels found below the Part tables. */
export function signingAreas(lines: readonly OcrLine[], image: GrayImage, below: number): SigningArea[] {
  const placed = lines.map((line) => line.words.filter((w) => w.text.trim() && w.bbox.y0 >= below));
  // A line of the form's type, measured on the page: the block's own words are too few and garbled to measure it.
  const lineHeight = image.width / 80;
  const ruled = horizontalLines(image, lineHeight * 3, { x0: 0, x1: image.width, y0: below, y1: image.height });

  const find = (field: SigningField): OcrBox | null => {
    for (const pattern of LABELS[field]) {
      for (const words of placed) {
        for (let i = 0; i < words.length; i++) {
          for (let size = 1; size <= 4 && i + size <= words.length; size++) {
            const run = words.slice(i, i + size);
            if (!pattern.test(run.map((w) => letters(w.text)).join(''))) continue;
            const first = run[0]!.bbox;
            const single = size === 1 && (field === 'date' || field === 'signatory');
            if (single && first.x0 < image.width * 0.45) continue;
            // "Name" alone is the 2012 signatory label, not the end of "Company Name".
            if (single && field === 'signatory' && letters(words[i - 1]?.text ?? '').startsWith('comp')) continue;
            return {
              x0: first.x0,
              y0: Math.min(...run.map((w) => w.bbox.y0)),
              x1: Math.max(...run.map((w) => w.bbox.x1)),
              y1: Math.max(...run.map((w) => w.bbox.y1)),
            };
          }
        }
      }
    }
    return null;
  };

  /** The ruled box right of the label: between the nearest lines above and below the label's middle. */
  const boxRightOf = (label: OcrBox): Area => {
    const middle = (label.y0 + label.y1) / 2;
    // The box starts right of where the label starts, and not far past its end: a label's last words may be unread.
    const right = (line: { from: number; to: number }) =>
      line.from > label.x0 && line.from < label.x1 + lineHeight * 8 && line.to > label.x1 + lineHeight * 2;
    const top = ruled.filter((l) => l.at < middle && middle - l.at < lineHeight * 6 && right(l)).at(-1);
    const bottom = ruled.find((l) => l.at > middle && l.at - middle < lineHeight * 6 && right(l));
    const x0 = Math.max(label.x1 + 4, top?.from ?? 0, bottom?.from ?? 0) + 6;
    const x1 = Math.min(image.width, top?.to ?? image.width, bottom?.to ?? image.width) - 5;
    return {
      x0,
      x1,
      y0: (top?.at ?? label.y0 - lineHeight * 0.5) + 6,
      y1: (bottom?.at ?? label.y1 + lineHeight * 0.5) - 5,
    };
  };

  /** Without its label, the signing date is the date printed in the block's right half. */
  const printedDate = (): Area | null => {
    const word = placed.flat().find((w) => DATE.test(w.text.replace(/\s+/g, '')) && w.bbox.x0 > image.width * 0.45);
    if (!word) return null;
    const pad = lineHeight * 0.4;
    return { x0: word.bbox.x0 - pad, x1: word.bbox.x1 + pad, y0: word.bbox.y0 - pad, y1: word.bbox.y1 + pad };
  };

  // The value boxes stacked down the right of the block, for values whose label was not read.
  const revision = placed.flat().some((w) => /2025\)?$/.test(w.text)) ? 2025 : 2012;
  const stack = boxStack(ruled, image.width);
  const stacked = (field: SigningField): Area | null => {
    const fromBottom = STACK_FROM_BOTTOM[revision][field];
    const box = fromBottom === undefined ? undefined : stack.at(-fromBottom);
    return box && stack.length >= Math.max(...Object.values(STACK_FROM_BOTTOM[revision])) ? box : null;
  };

  const areas: SigningArea[] = [];
  for (const field of ['registration', 'contractor', 'date', 'signatory'] as const) {
    const label = find(field);
    if (!label) {
      const area = stacked(field) ?? (field === 'date' ? printedDate() : null);
      if (area) areas.push({ field, area, kind: field === 'date' ? 'date' : 'text' });
      continue;
    }
    const area =
      field === 'registration'
        ? // The 2012 e-form prints the number in small boxes along the label's line.
          {
            x0: label.x1 + 4,
            x1: Math.min(image.width, label.x1 + lineHeight * 16),
            y0: label.y0 - lineHeight * 0.6,
            y1: label.y1 + lineHeight * 0.6,
          }
        : boxRightOf(label);
    if (area.x1 - area.x0 > lineHeight && area.y1 - area.y0 > lineHeight * 0.6) {
      areas.push({ field, area, kind: field === 'date' ? 'date' : 'text' });
    }
  }
  return areas;
}

/**
 * Where each value's box sits in the right-hand stack, counted from the bottom: on the 2012 e-form the signatory's
 * name, company name, telephone and date; on Rev 1/2025 registration number, contractor, telephone, email, date and
 * remark (its signatory's name is on the left).
 */
const STACK_FROM_BOTTOM: Record<2012 | 2025, Partial<Record<SigningField, number>>> = {
  2012: { date: 1, contractor: 3, signatory: 4 },
  2025: { date: 2, contractor: 5, registration: 6 },
};

/**
 * The boxes of the right-hand stack, top to bottom: pairs of ruled lines in the page's right half that start and end
 * at the same x, as each box has its own top and bottom line.
 */
export function boxStack(ruled: readonly RuledLine[], pageWidth: number): Area[] {
  const right = ruled.filter((line) => line.from > pageWidth * 0.5);
  const same = (a: RuledLine, b: RuledLine) => Math.abs(a.from - b.from) < 15 && Math.abs(a.to - b.to) < 15;
  const column = right.map((line) => right.filter((other) => same(line, other))).sort((a, b) => b.length - a.length)[0];
  if (!column || column.length < 2) return [];
  const boxes: Area[] = [];
  for (let i = 0; i + 1 < column.length; i += 2) {
    const [top, bottom] = [column[i]!, column[i + 1]!];
    boxes.push({ x0: top.from + 6, x1: top.to - 5, y0: top.at + 6, y1: bottom.at - 5 });
  }
  return boxes;
}

/** FSI contractor registration numbers as printed, such as `RC3/0999`, from the 2012 form's boxes too. */
export function registrationNumbers(text: string): string[] {
  return [...text.matchAll(/R\s*C\s*(\d)\s*[/|lI1]?\s*(\d{4})/g)].map(([, cls, number]) => `RC${cls}/${number}`);
}
