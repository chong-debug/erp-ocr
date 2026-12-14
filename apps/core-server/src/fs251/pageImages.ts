import sharp from 'sharp';

import { pdfText } from '../tender/pdfText';

/** Content types an FS251 upload may have. */
export const FS251_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** PDF pages render at this multiple of 72 dpi, about 122 dpi, as in the PoC. */
const PDF_RENDER_SCALE = 1.7;

/** Images are reduced to fit this box before OCR, as in the PoC. */
const MAX_IMAGE_SIDE = 2800;

/** Pixel limit for uploaded images, against decompression bombs. */
export const MAX_IMAGE_PIXELS = 100_000_000;

/** An opened FS251 file: each page's native text and a way to render it as a PNG. */
export interface PageSource {
  pages: readonly { page: number; text: string }[];
  render(page: number): Promise<Buffer>;
  close(): Promise<void>;
}

/** An image upload is one page without native text; EXIF rotation is applied when rendering. */
function openImage(data: Uint8Array): PageSource {
  return {
    pages: [{ page: 1, text: '' }],
    async render(page) {
      if (page !== 1) throw new Error('An uploaded image contains one page.');
      return sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS })
        .rotate()
        .resize({ width: MAX_IMAGE_SIDE, height: MAX_IMAGE_SIDE, fit: 'inside', withoutEnlargement: true })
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
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: true, verbosity: 0 }).promise;
  return {
    pages,
    async render(n) {
      if (n < 1 || n > doc.numPages) throw new Error('Invalid page number.');
      const page = await doc.getPage(n);
      try {
        const viewport = page.getViewport({ scale: PDF_RENDER_SCALE });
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
