import { mkdir } from 'node:fs/promises';

import type { Fs251CriticalOcr, PageOrientation } from '@erp-ocr/schema';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';

import { type FormValue, type OcrBox, type OcrLine, readFormFields } from './formFields';
import { chooseOrientation, type OrientationProbe, type QuarterTurn } from './orientation';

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
      return (data.blocks ?? [])
        .flatMap((block) => block.paragraphs)
        .flatMap((paragraph) => paragraph.lines)
        .map((line) => ({ words: line.words.map(({ text, confidence, bbox }) => ({ text, confidence, bbox })) }));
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

  async close(): Promise<void> {
    const workers = [this.pageWorker, this.fieldWorker];
    this.pageWorker = this.fieldWorker = undefined;
    await Promise.all(workers.map(async (worker) => (await worker?.catch(() => undefined))?.terminate()));
  }
}
