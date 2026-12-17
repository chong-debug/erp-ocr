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

/** The least confidence of a turned reading that finds no form labels; barcode stripes read at 35 to 58. */
const TURN_CONFIDENCE = 60;

/**
 * Choose the page's rotation from OCR readability and form labels, never from its aspect ratio. Ported from the SAIF
 * OCR PoC. With weak or close evidence, or without all four probes, the page is left as is and marked uncertain.
 *
 * Unlike the PoC, a reading that finds form labels counts even with little text, and a page is not turned away from
 * an upright reading that finds at least as many labels. A turn without labels also needs the confidence of printed
 * text: read sideways, a page of barcodes passes for text at a lower confidence.
 */
export function chooseOrientation(probes: readonly OrientationProbe[]): PageOrientation {
  const ranked = probes
    .map((probe) => {
      const text = probe.text.replace(/\s+/g, ' ');
      const readable = text.replace(/[^\p{L}\p{N}]/gu, '').length;
      const confidence = Number.isFinite(probe.confidence) ? probe.confidence : 0;
      const labels = Math.min(4, FORM_LABELS.filter((label) => label.test(text)).length);
      const score = readable < 40 && !labels ? 0 : confidence + labels * 12;
      return { rotation: probe.rotation, confidence, score, labels };
    })
    .sort((a, b) => b.score - a.score || a.rotation - b.rotation);
  const [best, next] = ranked;
  const upright = ranked.find((probe) => probe.rotation === 0);
  const keepUpright = !!best && !!upright && best.rotation !== 0 && upright.labels > 0 && upright.labels >= best.labels;
  const uncertain =
    !best ||
    keepUpright ||
    best.confidence < 35 ||
    best.score < 45 ||
    (best.rotation !== 0 && !best.labels && best.confidence < TURN_CONFIDENCE) ||
    (!!next && best.score - next.score < 8) ||
    ranked.length !== 4;
  return {
    correction: uncertain || !best ? 0 : best.rotation,
    uncertain: uncertain && !keepUpright,
    probes: ranked.map(({ rotation, confidence, score }) => ({ rotation, confidence, score })),
  };
}
