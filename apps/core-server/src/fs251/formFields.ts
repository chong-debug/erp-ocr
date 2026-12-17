/**
 * Read an FS251 page's serial number, client and premises from OCR word boxes, by where each value sits relative to
 * its printed label. Pure, so it can be tested without running OCR.
 *
 * Two layouts are known. The 2012 e-form ("F.S. 251 (Rev. 01/2012)") prints each value in a box below its label and
 * the premises as one free-text address. The boxed form prints each premises part in a box to the right of its label
 * (Block, Name of Building, Name of Estate/Village, Number and Name of Street/Lot, District).
 */

export interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrWord {
  text: string;
  confidence: number;
  bbox: OcrBox;
}

/** One line as the OCR engine grouped it; a line may run across several columns of the form. */
export interface OcrLine {
  words: readonly OcrWord[];
}

/** A value read from the page, with the mean confidence of its words and the box around them. */
export interface FormValue {
  text: string;
  confidence: number;
  box: OcrBox;
}

export interface FormFields {
  layout: 'structured' | 'free_text' | 'unknown';
  /** 11 or 18 digits, as printed without spaces; the lowest confidence of its digit groups. */
  serial: FormValue | null;
  /** Where the serial is printed, when its label was found but no serial was read: worth a second, closer read. */
  serialArea: OcrBox | null;
  client: FormValue | null;
  /** The e-form's free-text address. */
  address: FormValue | null;
  /** The boxed form's premises parts. */
  block: FormValue | null;
  building: FormValue | null;
  estate: FormValue | null;
  street: FormValue | null;
  district: FormValue | null;
}

/** A serial number is 11 or 18 digits. */
export const SERIAL_PATTERN = /^(?:\d{11}|\d{18})$/;

interface PlacedWord extends OcrWord {
  line: number;
}

/** A label's words joined: lower case, letters, digits and slashes only. */
const labelForm = (text: string) => text.toLowerCase().replace(/[^a-z0-9/]/g, '');

/** Box-border and bracket characters the OCR attaches to the start or end of a word. */
const trimBorders = (text: string) => text.replace(/^[|[\]{}]+/, '').replace(/[|[\]{}]+$/, '');

const union = (boxes: readonly OcrBox[]): OcrBox => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});

const centreY = (b: OcrBox) => (b.y0 + b.y1) / 2;

/** Words below this confidence are noise: Chinese labels read by the English engine, QR codes, box borders. */
const MIN_WORD_CONFIDENCE = 40;
/** Right of this share of the page width sits the e-form's QR code; only confident words there are kept. */
const QR_COLUMN = 0.78;
const QR_COLUMN_CONFIDENCE = 60;

export function readFormFields(lines: readonly OcrLine[], pageWidth: number): FormFields {
  const words: PlacedWord[] = lines.flatMap((line, index) =>
    line.words.filter((word) => word.text.trim()).map((word) => ({ ...word, line: index })),
  );
  const confident = words.filter((w) => w.confidence >= 80).map((w) => w.bbox.y1 - w.bbox.y0);
  // The height of a line of type; boxes and tolerances are measured in it.
  const lineHeight = confident.length ? confident.sort((a, b) => a - b)[Math.floor(confident.length / 2)]! : 20;

  /** The first run of words on one OCR line that spells the label; `where` picks among the occurrences. */
  const findLabel = (spelling: readonly string[], where: (box: OcrBox) => boolean = () => true): OcrBox | null => {
    for (let index = 0; index < lines.length; index++) {
      const placed = words.filter((w) => w.line === index);
      for (let i = 0; i + spelling.length <= placed.length; i++) {
        const run = placed.slice(i, i + spelling.length);
        if (run.every((w, k) => labelForm(w.text) === spelling[k])) {
          const box = union(run.map((w) => w.bbox));
          if (where(box)) return box;
        }
      }
    }
    return null;
  };

  const isNoise = (w: OcrWord) =>
    w.confidence < MIN_WORD_CONFIDENCE ||
    // Punctuation alone is a box border, except a confident dash, ampersand or slash between words.
    (!/[\p{L}\p{N}]/u.test(w.text) && !(w.confidence >= 80 && /^[-&/]$/.test(w.text))) ||
    (w.bbox.x0 > pageWidth * QR_COLUMN && w.confidence < QR_COLUMN_CONFIDENCE);

  /** Words in the region, grouped into lines top to bottom; lines with under three letters or digits are dropped. */
  const valueIn = (inRegion: (box: OcrBox) => boolean, maxLines: number): FormValue | null => {
    const kept = words.filter((w) => !isNoise(w) && inRegion(w.bbox));
    const byLine = new Map<number, PlacedWord[]>();
    for (const word of kept) byLine.set(word.line, [...(byLine.get(word.line) ?? []), word]);
    const valueLines = [...byLine.values()]
      .map((lineWords) => lineWords.sort((a, b) => a.bbox.x0 - b.bbox.x0))
      .filter(
        (lineWords) =>
          lineWords
            .map((w) => w.text)
            .join('')
            .replace(/[^\p{L}\p{N}]/gu, '').length >= 3,
      )
      .sort((a, b) => centreY(union(a.map((w) => w.bbox))) - centreY(union(b.map((w) => w.bbox))))
      .slice(0, maxLines);
    const chosen = valueLines.flat();
    if (!chosen.length) return null;
    const text = valueLines
      .map((lineWords) => lineWords.map((w) => trimBorders(w.text)).join(' '))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      text,
      confidence: chosen.reduce((sum, w) => sum + w.confidence, 0) / chosen.length,
      box: union(chosen.map((w) => w.bbox)),
    };
  };

  /** The e-form: the value is in the box below the label, down to the next label. */
  const below = (label: OcrBox, stopY: number, maxLines: number) =>
    valueIn((b) => b.y0 >= label.y1 - lineHeight * 0.3 && b.y1 <= stopY && b.x0 >= label.x0 - lineHeight * 2, maxLines);

  /** The boxed form: the value is in the box right of the label, up to the next label on that row. */
  const rightOf = (label: OcrBox, stopX: number) =>
    valueIn((b) => {
      const y = centreY(b);
      return (
        b.x0 >= label.x1 - lineHeight * 0.2 &&
        b.x1 <= stopX &&
        y >= centreY(label) - lineHeight * 2.4 &&
        y <= centreY(label) + lineHeight * 1.2
      );
    }, 3);

  const left = (b: OcrBox) => b.x0 < pageWidth * 0.4;
  const title = findLabel(['certificate', 'of', 'fire']);
  const clientLabel = findLabel(['name', 'of', 'client'], left);
  const addressLabel = findLabel(['address'], left);
  const typeOfBuilding = findLabel(['type', 'of', 'building']) ?? findLabel(['part', '1']);
  const buildingLabel = findLabel(['name', 'of', 'building']) ?? findLabel(['building'], (b) => b.x0 > pageWidth * 0.2);
  const estateLabel =
    findLabel(['name', 'of', 'estate/village']) ?? findLabel(['estate/village']) ?? findLabel(['estate/', 'village']);
  const streetLabel = findLabel(['name', 'of', 'street/lot']) ?? findLabel(['street/lot']);
  const districtLabel = findLabel(['district']);
  const blockLabel = findLabel(['block'], (b) => b.x0 < pageWidth * 0.3);
  const structured = Boolean(estateLabel || streetLabel || (buildingLabel && !addressLabel));
  const layout: FormFields['layout'] = structured ? 'structured' : addressLabel ? 'free_text' : 'unknown';
  const pageEnd = Math.max(...words.map((w) => w.bbox.y1), 0);

  // The e-form prints the client below its label, the boxed form on the label's row; without the label, it is the
  // first line after the certificate title.
  const clientStop = addressLabel?.y0 ?? buildingLabel?.y0 ?? typeOfBuilding?.y0 ?? pageEnd;
  const client = clientLabel
    ? structured
      ? valueIn((b) => b.x0 >= clientLabel.x1 && Math.abs(centreY(b) - centreY(clientLabel)) <= lineHeight * 1.2, 1)
      : below(clientLabel, clientStop, 2)
    : title
      ? valueIn((b) => b.y0 >= title.y1 && b.y1 <= clientStop && b.x0 < pageWidth * 0.6, 1)
      : null;

  let address: FormValue | null = null;
  if (!structured) {
    // Without its label, the address is what lies between the client and the building type.
    const start = addressLabel ?? client?.box ?? null;
    if (start) address = below(start, typeOfBuilding?.y0 ?? pageEnd, 3);
  }

  const rightEdge = pageWidth;
  const nextRight = (label: OcrBox | null, ...others: (OcrBox | null)[]) => {
    if (!label) return rightEdge;
    const xs = others
      .filter((o): o is OcrBox => !!o && o.x0 > label.x1 && Math.abs(centreY(o) - centreY(label)) < lineHeight * 3)
      .map((o) => o.x0);
    return Math.min(rightEdge, ...xs);
  };
  const part = (label: OcrBox | null, ...others: (OcrBox | null)[]) =>
    structured && label ? rightOf(label, nextRight(label, ...others)) : null;
  // The territory tick boxes (HK, K, NT) end the district's box.
  const territory = findLabel(['hk'], (b) => b.x0 > pageWidth * 0.5);
  const all = [blockLabel, buildingLabel, estateLabel, streetLabel, districtLabel, territory];

  const serialLabel = findLabel(['serial', 'number']) ?? findLabel(['serial', 'no']);
  const serial = readSerial(words, serialLabel, lineHeight);
  return {
    layout,
    serial,
    serialArea:
      serial || !serialLabel
        ? null
        : {
            x0: Math.max(0, serialLabel.x0 - lineHeight * 3),
            y0: Math.max(0, serialLabel.y0 - lineHeight),
            x1: pageWidth,
            y1: serialLabel.y1 + lineHeight * 5,
          },
    client,
    address,
    block: part(blockLabel, ...all),
    building: part(buildingLabel, ...all),
    estate: part(estateLabel, ...all),
    street: part(streetLabel, ...all),
    district: part(districtLabel, ...all),
  };
}

/**
 * The serial number: digit groups on one line near the "Serial Number" label (below it or to its right), joined when
 * close together, that make 11 or 18 digits. The nearest such run to the label wins.
 */
function readSerial(words: readonly PlacedWord[], label: OcrBox | null, lineHeight: number): FormValue | null {
  const digits = words.filter((w) => /^[^\p{L}]*\d[\d\s]*[^\p{L}]*$/u.test(w.text) && w.confidence > 0);
  // The same area as `serialArea`.
  const near = (b: OcrBox) =>
    !label || (b.y0 >= label.y0 - lineHeight && b.y1 <= label.y1 + lineHeight * 5 && b.x1 >= label.x0 - lineHeight * 3);
  const runs: PlacedWord[][] = [];
  for (const line of new Set(digits.map((w) => w.line))) {
    const onLine = digits.filter((w) => w.line === line && near(w.bbox)).sort((a, b) => a.bbox.x0 - b.bbox.x0);
    let run: PlacedWord[] = [];
    for (const word of onLine) {
      const previous = run.at(-1);
      if (previous && word.bbox.x0 - previous.bbox.x1 > lineHeight * 2) {
        runs.push(run);
        run = [];
      }
      run.push(word);
    }
    if (run.length) runs.push(run);
  }
  const candidates = runs
    .map((run) => ({ run, value: run.map((w) => w.text.replace(/\D/g, '')).join('') }))
    .filter(({ value }) => SERIAL_PATTERN.test(value))
    .map(({ run, value }) => {
      const box = union(run.map((w) => w.bbox));
      return { value, box, confidence: Math.min(...run.map((w) => w.confidence)) };
    })
    .sort((a, b) =>
      label
        ? Math.abs(centreY(a.box) - centreY(label)) - Math.abs(centreY(b.box) - centreY(label))
        : b.confidence - a.confidence,
    );
  const best = candidates[0];
  return best ? { text: best.value, confidence: best.confidence, box: best.box } : null;
}
