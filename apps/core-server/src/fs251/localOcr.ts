import { mkdir } from 'node:fs/promises';

import type { Fs251CriticalOcr, PageOrientation } from '@erp-ocr/schema';
import sharp from 'sharp';
import { createWorker, type Bbox, type Line, PSM, type Word, type Worker } from 'tesseract.js';

import { chooseOrientation, type OrientationProbe, type QuarterTurn } from './orientation';

/** An upright page image and how it was turned. */
export interface PreparedPage {
  image: Buffer;
  orientation: PageOrientation;
}

type Region = Fs251CriticalOcr['regions']['serial'];

const EMPTY_REGION: Region = [0, 0, 0, 0];
const QUARTER_TURNS: readonly QuarterTurn[] = [0, 90, 180, 270];

/** Lower-case letters and digits separated by single spaces, for matching printed labels. */
const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The smallest box around the words. */
const boxOf = (words: readonly Pick<Word, 'bbox'>[]): Bbox => ({
  x0: Math.min(...words.map((w) => w.bbox.x0)),
  y0: Math.min(...words.map((w) => w.bbox.y0)),
  x1: Math.max(...words.map((w) => w.bbox.x1)),
  y1: Math.max(...words.map((w) => w.bbox.y1)),
});

/** Remove a leading field label and bracket from an OCR line. */
const stripFieldLabel = (s: string) =>
  s
    .replace(/^.*?\[/, '')
    .replace(/^(?:name of client|client name|name of building|address)\s*/i, '')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/[[\]]+$/g, '')
    .trim();

/**
 * Tesseract OCR for FS251 pages, ported from the SAIF OCR PoC. One instance serves one job: its engines start on first
 * use and `close` stops them. Language data is read from, or downloaded once into, `cachePath`.
 */
export class LocalOcr {
  private pageWorker?: Promise<Worker>;
  private fieldWorker?: Promise<Worker>;

  constructor(private readonly cachePath: string) {}

  /** English and Traditional Chinese, for orientation and page text. */
  private page(): Promise<Worker> {
    return (this.pageWorker ??= this.start(['eng', 'chi_tra']));
  }

  /** English only, for the label-anchored field reads. */
  private field(): Promise<Worker> {
    return (this.fieldWorker ??= this.start(['eng']));
  }

  private async start(langs: string[]): Promise<Worker> {
    await mkdir(this.cachePath, { recursive: true });
    return createWorker(langs, 1, { cachePath: this.cachePath, logger: () => {} });
  }

  /**
   * Find the upright rotation by reading the page at each quarter turn, then turn the page. The rendering already
   * applies PDF `/Rotate` and image EXIF orientation; this is the remaining correction for scans fed in sideways.
   */
  async prepare(rendered: Buffer): Promise<PreparedPage> {
    const worker = await this.page();
    const probes: OrientationProbe[] = [];
    for (const rotation of QUARTER_TURNS) {
      const image = await sharp(rendered)
        .rotate(rotation, { background: 'white' })
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      const { data } = await worker.recognize(image);
      probes.push({ rotation, confidence: data.confidence, text: data.text });
    }
    const orientation = chooseOrientation(probes);
    const image = orientation.correction
      ? await sharp(rendered).rotate(orientation.correction, { background: 'white' }).png().toBuffer()
      : rendered;
    return { image, orientation };
  }

  /** The text of an upright page, in English and Traditional Chinese. */
  async text(image: Buffer): Promise<string> {
    const { data } = await (await this.page()).recognize(image);
    return data.text;
  }

  /**
   * Read the serial number, client and premises next to their printed labels. Serial candidates are digit runs from the
   * page's word boxes, re-read in a padded crop with a digits-only whitelist; a valid serial has 11 or 18 digits.
   */
  async criticalFields(image: Buffer): Promise<Fs251CriticalOcr> {
    const worker = await this.field();
    const { width, height } = await sharp(image).metadata();
    const norm = (b: Bbox): Region => [b.x0 / width, b.y0 / height, (b.x1 - b.x0) / width, (b.y1 - b.y0) / height];

    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, tessedit_char_whitelist: '' });
    const page = (await worker.recognize(image, {}, { text: true, blocks: true })).data;
    const lines: Line[] = (page.blocks ?? [])
      .flatMap((block) => block.paragraphs)
      .flatMap((paragraph) => paragraph.lines)
      .filter((line) => line.text.trim());

    const labelIndex = (patterns: RegExp[]) =>
      lines.findIndex((line) => patterns.some((p) => p.test(clean(line.text))));
    const serialLabel = labelIndex([/serial number/, /serial no/]);
    const clientLabel = labelIndex([/name of client/, /client name/]);
    const addressLabel = labelIndex([/address/, /name of building/, /name of estate/]);
    const buildingLabel = labelIndex([/name of building/]);
    const titleIndex = lines.findIndex((line) => /certificate of fire service/.test(clean(line.text)));
    const structured = lines.some((line) => /name of building|name of estate|type of building/.test(clean(line.text)));
    const layout: Fs251CriticalOcr['layout'] = structured ? 'structured' : addressLabel >= 0 ? 'free_text' : 'unknown';

    const padded = (b: Bbox, px: number, py: number) => {
      const left = Math.max(0, Math.floor(b.x0 - px));
      const top = Math.max(0, Math.floor(b.y0 - py));
      return {
        left,
        top,
        width: Math.min(width - left, Math.max(1, Math.ceil(b.x1 - b.x0 + 2 * px))),
        height: Math.min(height - top, Math.max(1, Math.ceil(b.y1 - b.y0 + 2 * py))),
      };
    };
    const readCrop = async (b: Bbox, digitsOnly: boolean) => {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        tessedit_char_whitelist: digitsOnly ? '0123456789' : '',
      });
      const lineHeight = b.y1 - b.y0;
      const box = padded(b, Math.max(8, lineHeight * 0.35), Math.max(5, lineHeight * 0.2));
      const crop = await sharp(image)
        .extract(box)
        .resize({ width: Math.max(500, box.width * 2) })
        .grayscale()
        .normalize()
        .png()
        .toBuffer();
      const { data } = await worker.recognize(crop);
      return {
        text: data.text
          .replace(/[\r\n]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
        confidence: data.confidence,
      };
    };

    // Adjacent digit tokens on one line form a serial candidate; a wide gap starts a new one.
    const serialGroups: { words: Word[]; lineIndex: number }[] = [];
    for (const [lineIndex, line] of lines.entries()) {
      const digits = line.words
        .filter((w) => /^[\dOIl|]+$/.test(w.text.replace(/[^\w]/g, '')))
        .sort((a, b) => a.bbox.x0 - b.bbox.x0);
      let group: Word[] = [];
      for (const word of digits) {
        const prev = group.at(-1);
        if (prev && word.bbox.x0 - prev.bbox.x1 > Math.max(12, (word.bbox.y1 - word.bbox.y0) * 1.6)) {
          serialGroups.push({ words: group, lineIndex });
          group = [];
        }
        group.push(word);
      }
      if (group.length) serialGroups.push({ words: group, lineIndex });
    }
    const serialCandidates = [];
    // Sequential: the crops share one engine whose parameters change per read.
    for (const { words, lineIndex } of serialGroups) {
      const b = boxOf(words);
      const read = await readCrop(b, true);
      const wordConfidence = words.reduce((sum, w) => sum + w.confidence, 0) / Math.max(1, words.length);
      serialCandidates.push({
        confidence: read.confidence || wordConfidence,
        b,
        lineIndex,
        digits: read.text.replace(/\D/g, ''),
      });
    }
    const nearLabel = (lineIndex: number) => Number(serialLabel >= 0 && Math.abs(lineIndex - serialLabel) < 2);
    const [selectedSerial] = serialCandidates
      .filter((c) => /^(?:\d{11}|\d{18})$/.test(c.digits))
      .sort((a, b) => nearLabel(b.lineIndex) - nearLabel(a.lineIndex) || b.confidence - a.confidence);

    /** A value read from the page, with the index of the line it came from. */
    type Value = { line: Line; index: number };
    /** The value after a label: the words right of it on its line, otherwise the next line unless that is a label. */
    const valueLine = (anchor: number, stop: RegExp[] = []): Value | undefined => {
      const base = lines[anchor];
      if (!base) return undefined;
      const right = base.words.filter((w) => w.bbox.x0 >= base.bbox.x0 + (base.bbox.x1 - base.bbox.x0) * 0.2);
      if (right.length) {
        return { line: { ...base, text: right.map((w) => w.text).join(' '), bbox: boxOf(right) }, index: anchor };
      }
      const next = lines[anchor + 1];
      return next && !stop.some((p) => p.test(clean(next.text))) ? { line: next, index: anchor + 1 } : undefined;
    };
    const at = (index: number): Value | undefined => {
      const line = lines[index];
      return line && { line, index };
    };
    const afterTitle = (offset: number) => (titleIndex >= 0 ? at(titleIndex + offset) : undefined);
    const clientValue =
      (clientLabel >= 0 ? valueLine(clientLabel, [/address/, /name of building/]) : undefined) ?? afterTitle(1);
    const buildingValue =
      (buildingLabel >= 0 ? valueLine(buildingLabel, [/type of building/, /address/]) : undefined) ?? afterTitle(2);
    // The PoC looked the building line up with `indexOf`, which misses a value read from the label's own line and
    // then took the page's first line as the address; the index is kept here instead.
    const addressValue = structured
      ? ((buildingValue ? at(buildingValue.index + 1) : undefined) ??
        lines
          .map((line, index) => ({ line, index }))
          .slice(Math.max(0, titleIndex + 1))
          .find(({ line }) => /street|road|district|shatin|fanling|siret|shing/.test(clean(line.text))) ??
        afterTitle(5))
      : addressLabel >= 0
        ? valueLine(addressLabel, [/type of building/, /part 1/, /part 2/, /part 3/])
        : afterTitle(3);
    const clientLine = clientValue?.line;
    const buildingLine = buildingValue?.line;
    const addressLine = addressValue?.line;

    const client = stripFieldLabel(clientLine?.text ?? '');
    const building = stripFieldLabel(buildingLine?.text ?? '');
    const addressText = layout === 'free_text' ? (addressLine?.text.replace(/^address\s*/i, '').trim() ?? '') : '';
    const premises =
      layout === 'structured' ? [building, addressLine?.text ?? ''].filter(Boolean).join(', ') : addressText;
    return {
      premises,
      client,
      building,
      addressText,
      layout,
      serial: selectedSerial?.digits ?? null,
      serialConfidence: selectedSerial?.confidence ?? null,
      clientConfidence: clientLine?.confidence ?? null,
      premisesConfidence: (layout === 'structured' ? buildingLine?.confidence : addressLine?.confidence) ?? null,
      regions: {
        serial: selectedSerial ? norm(selectedSerial.b) : EMPTY_REGION,
        client: clientLine ? norm(clientLine.bbox) : EMPTY_REGION,
        ...(buildingLine && { building: norm(buildingLine.bbox) }),
        ...(addressLine && { addressText: norm(addressLine.bbox) }),
      },
      method: 'tesseract-page-geometry-v1',
    };
  }

  async close(): Promise<void> {
    const workers = [this.pageWorker, this.fieldWorker];
    this.pageWorker = this.fieldWorker = undefined;
    await Promise.all(workers.map(async (worker) => (await worker?.catch(() => undefined))?.terminate()));
  }
}
