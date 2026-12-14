import type { PageOrientation } from '@erp-ocr/schema';

export type QuarterTurn = PageOrientation['correction'];

/** OCR of the page turned by `rotation`. */
export interface OrientationProbe {
  rotation: QuarterTurn;
  confidence: number;
  text: string;
}

/** Bilingual FS251 form labels; finding them is strong evidence the page reads upright. */
const FORM_LABELS = [
  /certificate of fire/i,
  /serial\s*(number|no)/i,
  /name of client/i,
  /address of building/i,
  /annual inspection/i,
  /消防裝置/,
  /顧客姓名/,
  /樓宇地址/,
];

/**
 * Choose the page's rotation from OCR readability and form labels, never from its aspect ratio. Ported from the SAIF
 * OCR PoC. With weak or close evidence, or without all four probes, the page is left as is and marked uncertain.
 */
export function chooseOrientation(probes: readonly OrientationProbe[]): PageOrientation {
  const ranked = probes
    .map((probe) => {
      const text = probe.text.replace(/\s+/g, ' ');
      const readable = text.replace(/[^\p{L}\p{N}]/gu, '').length;
      const confidence = Number.isFinite(probe.confidence) ? probe.confidence : 0;
      const labels = Math.min(4, FORM_LABELS.filter((label) => label.test(text)).length);
      const score = readable < 40 ? 0 : confidence + labels * 12;
      return { rotation: probe.rotation, confidence, score };
    })
    .sort((a, b) => b.score - a.score || a.rotation - b.rotation);
  const [best, next] = ranked;
  const uncertain =
    !best || best.confidence < 35 || best.score < 45 || (!!next && best.score - next.score < 8) || ranked.length !== 4;
  return { correction: uncertain || !best ? 0 : best.rotation, uncertain, probes: ranked };
}
