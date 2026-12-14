/** Abbreviations seen in tenders and certificates, expanded before comparing wording. */
const EXPANSIONS: [RegExp, string][] = [
  [/\bpwh\b/g, 'prince of wales hospital'],
  [/\bndh\b/g, 'north district hospital'],
  [/\btph\b/g, 'tai po hospital'],
  [/\btmh\b/g, 'tuen mun hospital'],
  [/\bblk\b/g, 'block'],
  [/\bqtrs\b/g, 'quarters'],
  [/\brm\b/g, 'room'],
  [/\bprofessorial\b/g, 'professional'],
  [/\bchildren wards\b/g, 'children'],
];

const STOP_WORDS = new Set('a an the of at in on to for and or with by from as into upon within'.split(' '));

/** Words after which a lone `a` is a block or unit letter, not an article. */
const UNIT_WORDS = ['block', 'tower', 'wing', 'phase', 'unit', 'room'];

/** Lower-case, expand known abbreviations and reduce punctuation to single spaces. Ported from the SAIF OCR PoC. */
export function normalize(input: string): string {
  let s = input.normalize('NFKC').toLowerCase().replace(/[–—]/g, ' ').replace(/&/g, ' and ');
  for (const [pattern, expansion] of EXPANSIONS) s = s.replace(pattern, expansion);
  return s
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Distinct comparison terms: words without function words, and Chinese text as character pairs. */
export function terms(input: string): string[] {
  const found = new Set<string>();
  const words = normalize(input).split(' ');
  for (const [wordIndex, word] of words.entries()) {
    for (const part of word.match(/[\p{Script=Han}]+|[^\p{Script=Han}]+/gu) ?? []) {
      if (/\p{Script=Han}/u.test(part)) {
        const chars = Array.from(part);
        if (chars.length === 1) {
          if (!['的', '及', '和'].includes(part)) found.add(part);
        } else {
          for (let i = 0; i < chars.length - 1; i++) found.add(chars.slice(i, i + 2).join(''));
        }
      } else if (part && (!STOP_WORDS.has(part) || (part === 'a' && UNIT_WORDS.includes(words[wordIndex - 1] ?? '')))) {
        found.add(part);
      }
    }
  }
  return [...found];
}

/**
 * Inverse document frequency over the contract's location names, one document per location. A term shared by many
 * locations, such as "hospital", weighs less than one that names a single place.
 */
export function inverseFrequencies(documents: readonly (readonly string[])[]): (term: string) => number {
  const frequency = new Map<string, number>();
  for (const names of documents) {
    for (const term of new Set(names.flatMap(terms))) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  }
  const n = documents.length;
  return (term) => 1 + Math.log(1 + (n + 0.5) / ((frequency.get(term) ?? 0) + 0.5));
}

/** 1 for equal terms; for similar Latin words of four or more letters, an edit-distance score of at least 0.8. */
function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (
    a.length < 4 ||
    b.length < 4 ||
    a.length > 40 ||
    b.length > 40 ||
    Math.abs(a.length - b.length) > 0.2 * Math.max(a.length, b.length) ||
    !(/^[a-z]+$/.test(a) && /^[a-z]+$/.test(b))
  ) {
    return 0;
  }
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  const score = 1 - row[b.length]! / Math.max(a.length, b.length);
  return score >= 0.8 ? score : 0;
}

/**
 * Weighted overlap of the two texts' terms, between 0 and 1. Each term pairs at most once; the result mixes the
 * overlap of both texts with how much of `b` is covered.
 */
export function weightedWording(a: string, b: string, weight: (term: string) => number): number {
  const x = terms(a);
  const y = terms(b);
  if (!x.length || !y.length) return 0;
  const pairs = x
    .flatMap((left, i) =>
      y.map((right, j) => ({ i, j, s: tokenSimilarity(left, right), w: Math.min(weight(left), weight(right)) })),
    )
    .filter((pair) => pair.s > 0)
    .sort((p, q) => q.s - p.s || q.w - p.w);
  const usedX = new Set<number>();
  const usedY = new Set<number>();
  let overlap = 0;
  for (const pair of pairs) {
    if (usedX.has(pair.i) || usedY.has(pair.j)) continue;
    usedX.add(pair.i);
    usedY.add(pair.j);
    overlap += pair.s * pair.w;
  }
  const totalX = x.reduce((sum, term) => sum + weight(term), 0);
  const totalY = y.reduce((sum, term) => sum + weight(term), 0);
  return Math.min(1, 0.7 * ((2 * overlap) / (totalX + totalY)) + 0.3 * (overlap / totalY));
}
