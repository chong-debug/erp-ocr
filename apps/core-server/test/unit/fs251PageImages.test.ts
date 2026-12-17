import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { openPageSource } from '../../src/fs251/pageImages';

/** A 64 × 64 CCITT Group 4 image of a dark square on a light background, as scanners store black-and-white pages. */
const FAX_SQUARE = Buffer.from('JqB4b/////yC43////////////////////+P////8AEAEA==', 'base64');

/** A one-page PDF whose only content is that fax image, drawn over the whole 64 × 64 pt page. */
function faxPdf(): Uint8Array {
  const content = 'q 64 0 0 64 0 0 cm /Im1 Do Q';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 64 64] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 64 /Rows 64 /BlackIs1 true >> /Length ${FAX_SQUARE.length} >>\nstream\n${FAX_SQUARE.toString('latin1')}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

describe('FS251 page images', () => {
  it('renders black-and-white fax scans instead of blank pages', async () => {
    const source = await openPageSource(faxPdf(), 'application/pdf');
    try {
      const { channels } = await sharp(await source.render(1)).stats();
      const [gray] = channels;
      // A blank render is uniformly white; the decoded square leaves both dark and light pixels.
      expect(gray!.min).toBeLessThan(64);
      expect(gray!.max).toBeGreaterThan(192);
    } finally {
      await source.close();
    }
  });
});
