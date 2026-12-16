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

/** `PREMISES_TENDER` with Division and Recipients columns, which fill each location's department and mail list. */
export const DIVISION_TENDER = buildPdf([
  [
    [40, 60, 'List of premises for the maintenance service'],
    [40, 100, 'No.'],
    [120, 100, 'Premises'],
    [260, 100, 'Division'],
    [360, 100, 'Recipients'],
    [500, 100, 'Quantity'],
    [40, 130, 'P1'],
    [120, 130, 'Kwai Chung Depot'],
    [260, 130, 'Water Supplies'],
    [360, 130, 'kc@example.com'],
    [500, 130, '1'],
    [40, 160, 'P2'],
    [120, 160, 'Tsuen Wan Depot'],
    [260, 160, 'Drainage Services'],
    [360, 160, 'Depot office'],
    [500, 160, '1'],
  ],
]);

/**
 * An infrastructure schedule laid out like 1144EM23T, with Structure but no Region column. Page 1 prints the
 * department above the table, a category in the item column and a region heading inside the Region column's bounds,
 * then a region heading below its last row; page 2 continues under that region with a new category between rows;
 * page 3 is the price list summary.
 */
export const INFRASTRUCTURE_TENDER = buildPdf([
  [
    [71, 40, 'Contract No. 1144EM23T'],
    [71, 52, 'Price List'],
    [71, 140, 'A1.'],
    [95, 140, 'Highways Department'],
    [81, 200, 'Item'],
    [118, 195, 'Structure'],
    [133, 206, 'No.'],
    [265, 200, 'Name of Venue'],
    [398, 195, 'Unit Rate'],
    [407, 206, '(HK$)'],
    [73, 240, 'Footbridges'],
    [177, 256, 'Hong Kong Region'],
    [86, 283, '1'],
    [126, 283, 'HF037'],
    [177, 283, 'HF037 Footbridge at Connaught Road'],
    [86, 313, '2'],
    [126, 313, 'HF069'],
    [177, 307, 'HF069 Footbridge across Causeway'],
    [177, 319, 'Road near Shelter Street'],
    [177, 360, 'Kowloon Region'],
  ],
  [
    [71, 40, 'Contract No. 1144EM23T'],
    [81, 100, 'Item'],
    [118, 95, 'Structure'],
    [133, 106, 'No.'],
    [265, 100, 'Name of Venue'],
    [398, 95, 'Unit Rate'],
    [407, 106, '(HK$)'],
    [86, 140, '3'],
    [126, 140, 'KF118'],
    [177, 134, 'KF118 Footbridge at Sham Mong Road'],
    [177, 146, 'and Hoi Fai Road'],
    [73, 170, 'Subways'],
    [86, 200, '4'],
    [126, 200, 'KS012'],
    [177, 200, 'KS012 Subway under Nathan Road'],
  ],
  [
    [85, 50, 'Contract No. 1144EM23T'],
    [85, 63, 'Price List'],
    [85, 110, 'SUMMARY OF PRICE LIST'],
    [85, 150, 'Part A carried forward from the location schedule'],
  ],
]);

/** An infrastructure schedule page the template reads badly: item 2 has no venue name and item 3's name repeats its code. */
export const UNREADABLE_PAGE_TENDER = buildPdf([
  [
    [71, 52, 'Price List'],
    [81, 100, 'Item'],
    [118, 95, 'Structure'],
    [265, 100, 'Name of Venue'],
    [398, 95, 'Unit Rate'],
    [86, 140, '1'],
    [126, 140, 'NF182'],
    [177, 140, 'NF182 Footbridge Tower linking to Kwai Fong'],
    [86, 170, '2'],
    [126, 170, 'NF190'],
    [86, 200, '3'],
    [126, 200, 'NF257'],
    [177, 200, 'NF257 Footbridge near NF257 Tseung Kwan O'],
  ],
]);
