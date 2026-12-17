import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import sharp from 'sharp';

import { pdfText } from '../tender/pdfText';

/**
 * pdf.js decodes CCITT fax and JBIG2 scans, and JPEG 2000 images, with WebAssembly decoders it loads from this folder.
 * Without it those images fail to decode and their pages render blank.
 */
const PDFJS_WASM_URL = `${join(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'wasm')}/`;

/** Content types an FS251 upload may have. */
export const FS251_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/**
 * How a page is rendered. `view` is the PoC's rendering, for previews, orientation and model images: PDF pages at
 * 1.7 × 72 dpi (about 122 dpi), images within 2800 px. `ocr` is for reading the form's fields: PDF pages at 300 dpi,
 * the resolution FS251 scans are made at, and images within 3600 px. Small type is misread at the `view` size.
 */
export type RenderDetail = 'view' | 'ocr';

const PDF_RENDER_SCALE: Record<RenderDetail, number> = { view: 1.7, ocr: 300 / 72 };
const MAX_IMAGE_SIDE: Record<RenderDetail, number> = { view: 2800, ocr: 3600 };

/** Pixel limit for uploaded images, against decompression bombs. */
export const MAX_IMAGE_PIXELS = 100_000_000;

/** An opened FS251 file: each page's native text and a way to render it as a PNG. */
export interface PageSource {
  pages: readonly { page: number; text: string }[];
  render(page: number, detail?: RenderDetail): Promise<Buffer>;
  close(): Promise<void>;
}

/** An image upload is one page without native text; EXIF rotation is applied when rendering. */
function openImage(data: Uint8Array): PageSource {
  return {
    pages: [{ page: 1, text: '' }],
    async render(page, detail = 'view') {
      if (page !== 1) throw new Error('An uploaded image contains one page.');
      const side = MAX_IMAGE_SIDE[detail];
      return sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS })
        .rotate()
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
    },
    async close() {},
  };
}

/** A PDF's pages, rendered with pdf.js onto an `@napi-rs/canvas` canvas; PDF `/Rotate` is applied by pdf.js. */
async function openPdf(data: Uint8Array, signal?: AbortSignal): Promise<PageSource> {
  const pages = (await pdfText(data, signal)).map(({ page, text }) => ({ page, text }));
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  // pdf.js may transfer the buffer to its worker, so give it a private copy.
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
    verbosity: 0,
    wasmUrl: PDFJS_WASM_URL,
  }).promise;
  return {
    pages,
    async render(n, detail = 'view') {
      if (n < 1 || n > doc.numPages) throw new Error('Invalid page number.');
      const page = await doc.getPage(n);
      try {
        const viewport = page.getViewport({ scale: PDF_RENDER_SCALE[detail] });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvas, viewport }).promise;
        return canvas.toBuffer('image/png');
      } finally {
        page.cleanup();
      }
    },
    async close() {
      await doc.loadingTask.destroy();
    },
  };
}

/** Open an uploaded FS251 file by its content type. */
export function openPageSource(data: Uint8Array, contentType: string, signal?: AbortSignal): Promise<PageSource> {
  return contentType === 'application/pdf' ? openPdf(data, signal) : Promise.resolve(openImage(data));
}
