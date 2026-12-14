import type { Fs251ReferenceFields } from '@erp-ocr/schema';

/** Lines that end the address block on an FS251 form. */
const AFTER_ADDRESS =
  /Type of Building|Part\s*1|Annual Maintenance|Industrial|Commercial|Domestic|Composite|Name of Client/i;

/**
 * Find the premises, client, serial number and stated contract in a page's text by their printed labels. Ported from
 * the SAIF OCR PoC. The result is reference evidence for review; it never fills a record's fields.
 */
export function extractFields(text: string): Fs251ReferenceFields {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const addressIndex = lines.findIndex((line) => /^Address\b/i.test(line));
  let premises = '';
  if (addressIndex >= 0) {
    const first =
      lines[addressIndex]!.match(/^Address\s*[:：]\s*(.+)$/i)?.[1]
        ?.replace(/地址/g, '')
        .trim() ?? '';
    // A short Chinese label after "Address" is the bilingual heading, not the address.
    const parts = /^[㐀-鿿\s]{1,4}$/.test(first) ? [] : first ? [first] : [];
    for (let j = addressIndex + 1; j < Math.min(lines.length, addressIndex + 5); j++) {
      const line = lines[j]!;
      if (AFTER_ADDRESS.test(line)) break;
      if (/^(?:[\W_]{0,4}|地址)$/.test(line) || line.length < 5) continue;
      parts.push(line);
    }
    premises = parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  const clientLine = lines.findIndex((line) => /Name of Client/i.test(line));
  const client =
    clientLine < 0
      ? ''
      : (lines[clientLine]!.match(/Name of Client\s*[:：]\s*(.+)/i)?.[1]?.trim() ?? lines[clientLine + 1] ?? '');
  const serial =
    text.match(/(?:Serial\s*(?:Number|No\.?))[^\d\n]*\n?\s*(\d[\d\s]{7,24})/i)?.[1]?.replace(/\s/g, '') ??
    text.match(/\b(?:10|30)\d{9}\b/)?.[0] ??
    null;
  const statedContract = text.match(/Contract\s*(?:No\.?|Number)\s*[:：]?\s*([A-Z0-9/-]+)/i)?.[1] ?? null;
  return { premises, client, serial, statedContract };
}

/** Text that suggests an FS251 certificate page worth reading the critical fields of. */
export function isCertificateCandidate(text: string): boolean {
  return (
    /CERTIFICATE\s+OF\s+FIRE|FS\s*251|Serial\s*(?:Number|No\.?)/i.test(text) && /Name of Client|Address/i.test(text)
  );
}
