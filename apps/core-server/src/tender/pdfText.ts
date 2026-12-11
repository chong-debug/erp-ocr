/** A positioned run of native PDF text; `y` grows downwards from the top of the page. */
export interface TextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageText {
  page: number;
  width: number;
  height: number;
  text: string;
  items: TextItem[];
}

/**
 * Read each page's native text layer with its positions. Scanned pages yield no items; this reads no image text.
 * Ported from the SAIF OCR PoC `pdfText`, without its SQLite cache.
 */
export async function pdfText(data: Uint8Array, signal?: AbortSignal): Promise<PageText[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // pdf.js may transfer the buffer to its worker, so give it a private copy.
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: true, verbosity: 0 }).promise;
  const pages: PageText[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const viewport = page.getViewport({ scale: 1 });
      // Marked-content entries carry no text; only text items have `str`.
      const items = content.items.flatMap((item): TextItem[] =>
        'str' in item && item.str.trim()
          ? [
              {
                text: item.str,
                x: Number(item.transform[4]),
                y: viewport.height - Number(item.transform[5]),
                width: item.width,
                height: item.height,
              },
            ]
          : [],
      );
      pages.push({
        page: n,
        width: viewport.width,
        height: viewport.height,
        text: items.map((item) => item.text).join('\n'),
        items,
      });
      page.cleanup();
    }
  } finally {
    await doc.loadingTask.destroy();
  }
  return pages;
}
