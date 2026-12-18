import { mkdir } from 'node:fs/promises';

import type { Fs251CertificateOcr, Fs251CriticalOcr, PageOrientation } from '@erp-ocr/schema';
import sharp from 'sharp';
import { createWorker, type Page, PSM, type Worker, type WorkerParams } from 'tesseract.js';

import { type CellKind, layoutTables, type ReadCell, readTables } from './certificateTable';
import { type FormValue, type OcrBox, type OcrLine, readFormFields } from './formFields';
import { chooseOrientation, type OrientationProbe, type QuarterTurn } from './orientation';
import { registrationNumbers, type SigningField, signingAreas } from './signingBlock';
import { clearBorders, estimateSkew, type GrayImage } from './tableGrid';

/** The method and version of the certificate reading, stored with it. */
export const CERTIFICATE_OCR_METHOD = 'tesseract-table-v1';

/** Codes and dates are one line of digits; other cells are blocks of text. */
const CELL_SETTINGS: Record<CellKind, Partial<WorkerParams>> = {
  code: { tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: '0123456789' },
  date: { tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: '0123456789/' },
  text: { tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: '' },
};

/** The OCR engine's lines of words, with each word's text, confidence and box. */
const linesOf = (page: Page): OcrLine[] =>
  (page.blocks ?? [])
    .flatMap((block) => block.paragraphs)
    .flatMap((paragraph) => paragraph.lines)
    .map((line) => ({ words: line.words.map(({ text, confidence, bbox }) => ({ text, confidence, bbox })) }));

/** What a code or date cell's single-line read must give to be kept without a second read. */
const DIGITS_READ: Record<Exclude<CellKind, 'text'>, RegExp> = {
  code: /\d/,
  date: /^\d{1,2}\/\d{1,2}\/\d{4}$/,
};

async function grayOf(image: Buffer): Promise<GrayImage> {
  const { data, info } = await sharp(image).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

/** An upright page image and how it was turned. */
export interface PreparedPage {
  image: Buffer;
  orientation: PageOrientation;
}

type Region = Fs251CriticalOcr['regions']['serial'];

const EMPTY_REGION: Region = [0, 0, 0, 0];
const QUARTER_TURNS: readonly QuarterTurn[] = [0, 90, 180, 270];

/**
 * Tesseract OCR for FS251 pages, ported from the SAIF OCR PoC. One instance serves one job: its engines start on first
 * use and `close` stops them. Language data is read from, or downloaded once into, `cachePath`.
 */
export class LocalOcr {
  private pageWorker?: Promise<Worker>;
  private fieldWorker?: Promise<Worker>;
  private cellWorker?: Promise<Worker>;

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
   * Read the serial number, client and premises by where they sit relative to their printed labels, from a page
   * rendered for OCR (about 300 dpi). The English engine reads the whole page once; `readFormFields` does the rest.
   */
  async criticalFields(image: Buffer): Promise<Fs251CriticalOcr> {
    const worker = await this.field();
    const { width, height } = await sharp(image).metadata();
    const read = async (area?: OcrBox): Promise<OcrLine[]> => {
      const rectangle = area && { left: area.x0, top: area.y0, width: area.x1 - area.x0, height: area.y1 - area.y0 };
      const { data } = await worker.recognize(image, { ...(rectangle && { rectangle }) }, { blocks: true });
      return linesOf(data);
    };
    const fields = readFormFields(await read(), width);
    // The page's segmentation can merge the serial into a neighbouring block; reading its area alone recovers it.
    if (fields.serialArea) fields.serial = readFormFields(await read(fields.serialArea), width).serial;
    const norm = (value: FormValue | null): Region | undefined =>
      value === null
        ? undefined
        : [
            value.box.x0 / width,
            value.box.y0 / height,
            (value.box.x1 - value.box.x0) / width,
            (value.box.y1 - value.box.y0) / height,
          ];
    const structured = fields.layout === 'structured';
    const parts = [fields.block, fields.building, fields.street, fields.estate, fields.district];
    const premises = structured
      ? parts
          .map((part) => part?.text)
          .filter(Boolean)
          .join(', ')
      : (fields.address?.text ?? '');
    const premisesValue = structured ? [fields.building, ...parts].find(Boolean) : fields.address;
    return {
      premises,
      client: fields.client?.text ?? '',
      building: fields.building?.text ?? '',
      addressText: structured ? '' : (fields.address?.text ?? ''),
      layout: fields.layout,
      serial: fields.serial?.text ?? null,
      serialConfidence: fields.serial?.confidence ?? null,
      clientConfidence: fields.client?.confidence ?? null,
      premisesConfidence: premisesValue?.confidence ?? null,
      regions: {
        serial: norm(fields.serial) ?? EMPTY_REGION,
        client: norm(fields.client) ?? EMPTY_REGION,
        ...(fields.building && { building: norm(fields.building) }),
        ...(fields.address && { addressText: norm(fields.address) }),
      },
      method: 'tesseract-labels-v2',
    };
  }

  /** English only, one cell at a time, set for the kind of cell it reads. */
  private cell(): Promise<Worker> {
    return (this.cellWorker ??= this.start(['eng']));
  }

  /**
   * Read the Part 1–3 tables and the contractor and signing boxes of an upright certificate page rendered for OCR
   * (about 300 dpi). The page is first turned level by its ruled lines; the English engine then reads the whole page
   * once to find the printed titles and headings, and each cell on its own, as cells read alone are read best.
   */
  async certificate(image: Buffer): Promise<Fs251CertificateOcr> {
    const skewDegrees = estimateSkew(await grayOf(image));
    const level = skewDegrees
      ? await sharp(image).rotate(-skewDegrees, { background: 'white' }).png().toBuffer()
      : image;
    const gray = await grayOf(level);
    const { data } = await (await this.field()).recognize(level, {}, { blocks: true });
    const lines = linesOf(data);

    const worker = await this.cell();
    let current: CellKind | null = null;
    const readCell: ReadCell = async (area, kind) => {
      if (kind !== current) {
        await worker.setParameters(CELL_SETTINGS[kind]);
        current = kind;
      }
      const left = Math.max(0, Math.round(area.x0));
      const top = Math.max(0, Math.round(area.y0));
      const width = Math.min(gray.width, Math.round(area.x1)) - left;
      const height = Math.min(gray.height, Math.round(area.y1)) - top;
      if (width < 4 || height < 4) return { text: '', confidence: 0 };
      const cut = await sharp(gray.data, { raw: { width: gray.width, height: gray.height, channels: 1 } })
        .extract({ left, top, width, height })
        .toColourspace('b-w')
        .raw()
        .toBuffer();
      if (cut.length !== width * height) throw new Error('A cell was not cut out as one greyscale channel.');
      const crop = await sharp(clearBorders(new Uint8Array(cut), width, height), {
        raw: { width, height, channels: 1 },
      })
        .extend({ top: 12, bottom: 12, left: 12, right: 12, background: 'white' })
        .png()
        .toBuffer();
      const { data: cell } = await worker.recognize(crop);
      if (kind === 'text' || DIGITS_READ[kind].test(cell.text.replace(/\s+/g, ''))) {
        return { text: cell.text, confidence: cell.confidence };
      }
      // A code or date the single-line read missed, as a number set apart in a tall cell, is read again as a block.
      await worker.setParameters({ ...CELL_SETTINGS[kind], tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      current = null;
      const { data: again } = await worker.recognize(crop);
      return again.text.replace(/\D/g, '').length > cell.text.replace(/\D/g, '').length
        ? { text: again.text, confidence: again.confidence }
        : { text: cell.text, confidence: cell.confidence };
    };

    const layouts = layoutTables(lines, gray);
    const { parts, warnings } = await readTables(layouts, gray, readCell);
    const tablesEnd = Math.max(0, ...layouts.flatMap((layout) => layout.rows.map((row) => row.y1)));
    const below = Math.round(tablesEnd || gray.height * 0.6);
    // The signing block mixes Chinese labels, boxes and stamps; read alone as sparse text, its labels are found.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: '' });
    current = null;
    const block = await sharp(gray.data, { raw: { width: gray.width, height: gray.height, channels: 1 } })
      .extract({ left: 0, top: below, width: gray.width, height: gray.height - below })
      .png()
      .toBuffer();
    const { data: signingText } = await worker.recognize(block, {}, { blocks: true });
    const signingLines = linesOf(signingText).map((line) => ({
      words: line.words.map((w) => ({ ...w, bbox: { ...w.bbox, y0: w.bbox.y0 + below, y1: w.bbox.y1 + below } })),
    }));
    const signing: Partial<Record<SigningField, string>> = {};
    for (const { field, area, kind } of signingAreas(signingLines, gray, below)) {
      // Box borders and signature strokes leave marks at the ends of a value.
      const text = (await readCell(area, kind)).text
        .replace(/\s+/g, ' ')
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.)]+$/gu, '')
        .trim();
      if (text) signing[field] = kind === 'date' ? text.replace(/\s+/g, '') : text;
    }
    return {
      method: CERTIFICATE_OCR_METHOD,
      skewDegrees,
      parts,
      contractor: {
        name: signing.contractor ?? null,
        registrationNumbers: registrationNumbers(signing.registration ?? ''),
      },
      signing: { signatoryName: signing.signatory ?? null, date: signing.date ?? null },
      warnings,
    };
  }

  async close(): Promise<void> {
    const workers = [this.pageWorker, this.fieldWorker, this.cellWorker];
    this.pageWorker = this.fieldWorker = this.cellWorker = undefined;
    await Promise.all(workers.map(async (worker) => (await worker?.catch(() => undefined))?.terminate()));
  }
}
