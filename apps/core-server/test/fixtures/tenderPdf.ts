/** Text placed at a position measured from the top-left corner of an A4 page, in points. */
export type PdfText = [x: number, top: number, text: string];

const PAGE_HEIGHT = 842;

/** Build an uncompressed PDF whose pages carry a native text layer, for parser tests. */
export function buildPdf(pages: readonly PdfText[][]): Uint8Array<ArrayBuffer> {
  const objects: string[] = [];
  // Object numbers are 1-based positions in `objects`.
  const add = (body: string) => objects.push(body);
  const catalog = add('');
  const pagesRoot = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = pages.map((items) => {
    const text = items
      .map(([x, top, s]) => `BT /F1 10 Tf 1 0 0 1 ${x} ${PAGE_HEIGHT - top} Tm (${s.replace(/[\\()]/g, '\\$&')}) Tj ET`)
      .join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`);
    return add(
      `<< /Type /Page /Parent ${pagesRoot} 0 R /MediaBox [0 0 595 ${PAGE_HEIGHT}] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
    );
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRoot} 0 R >>`;
  objects[pagesRoot - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = Buffer.byteLength(pdf);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

/** A two-page health-venue schedule: a headed table, then a headerless continuation. */
export const HEALTH_VENUE_TENDER = buildPdf([
  [
    [40, 60, 'Schedule of rates: location schedule for the maintenance service'],
    [40, 100, 'Item'],
    [120, 100, 'Name of Venue'],
    [330, 100, 'Quantity'],
    [40, 130, 'A1.1'],
    [120, 130, 'Kwai Chung Clinic'],
    [330, 130, '1'],
    [40, 160, 'A1.2'],
    [120, 160, 'Tsuen Wan Clinic'],
    [330, 160, '1'],
    [40, 190, 'A2.1'],
    [120, 190, 'Yuen Long Clinic'],
    [330, 190, '2'],
  ],
  [
    [40, 130, 'A2.2'],
    [120, 130, 'Sheung Shui Clinic'],
    [330, 130, '1'],
  ],
]);

/** A PDF with text but no location schedule. */
export const PLAIN_PDF = buildPdf([[[40, 100, 'General conditions of contract, with no location schedule at all.']]]);

/** A schedule whose headers no built-in template knows, so only Full AI extraction can read it. */
export const PREMISES_TENDER = buildPdf([
  [
    [40, 60, 'List of premises for the maintenance service'],
    [40, 100, 'No.'],
    [120, 100, 'Premises'],
    [330, 100, 'Quantity'],
    [40, 130, 'P1'],
    [120, 130, 'Kwai Chung Depot'],
    [330, 130, '1'],
    [40, 160, 'P2'],
    [120, 160, 'Tsuen Wan Depot'],
    [330, 160, '1'],
  ],
]);
