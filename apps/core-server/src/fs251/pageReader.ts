import type { Fs251CriticalOcr } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import sharp from 'sharp';

import { AppConfig } from '../config';
import { LocalOcr, type PreparedPage } from './localOcr';
import { openPageSource } from './pageImages';

/** An open FS251 file whose pages can be read. Page preparation is remembered, so OCR turns each page only once. */
export interface Fs251OpenFile {
  pages: readonly { page: number; text: string }[];
  /** The page rendered and turned upright. */
  prepare(page: number): Promise<PreparedPage>;
  /** Local OCR text of the upright page. */
  ocrText(page: number): Promise<string>;
  /** Local OCR of the serial, client and premises by their printed labels, from a 300 dpi rendering. */
  criticalFields(page: number): Promise<Fs251CriticalOcr>;
  close(): Promise<void>;
}

/** The OCR engines of one job; closing the session stops them. */
export interface Fs251ReadingSession {
  open(data: Uint8Array, contentType: string, signal?: AbortSignal): Promise<Fs251OpenFile>;
  close(): Promise<void>;
}

/** Opens uploaded FS251 files for the extraction job; tests replace it to avoid running OCR. */
export class Fs251PageReader {
  @Inject() declare private appConfig: AppConfig;

  session(): Fs251ReadingSession {
    const ocr = new LocalOcr(this.appConfig.fs251.ocrDataPath);
    return {
      async open(data, contentType, signal) {
        const source = await openPageSource(data, contentType, signal);
        const prepared = new Map<number, Promise<PreparedPage>>();
        const prepare = (page: number) => {
          let pending = prepared.get(page);
          if (!pending) {
            pending = source.render(page).then((image) => ocr.prepare(image));
            prepared.set(page, pending);
          }
          return pending;
        };
        return {
          pages: source.pages,
          prepare,
          ocrText: async (page) => ocr.text((await prepare(page)).image),
          criticalFields: async (page) => {
            // Read at the OCR resolution, turned as the prepared page was.
            const { orientation } = await prepare(page);
            const rendered = await source.render(page, 'ocr');
            const upright = orientation.correction
              ? await sharp(rendered).rotate(orientation.correction, { background: 'white' }).png().toBuffer()
              : rendered;
            return ocr.criticalFields(upright);
          },
          close: () => source.close(),
        };
      },
      close: () => ocr.close(),
    };
  }
}
