import type { JsonValue } from '@erp-ocr/schema';
import { describe, expect, it } from 'vitest';

import { extractTender } from '../../src/tender/extractTender';
import { pdfText } from '../../src/tender/pdfText';
import {
  checkImageRow,
  dedupeRows,
  discoverAndExtract,
  rangePages,
  rowTexts,
  settleRegions,
  type TenderModelCaller,
  type TenderStage,
  wordsNotInText,
} from '../../src/tender/tenderAi';
import { buildPdf, PREMISES_TENDER } from '../fixtures/tenderPdf';

/** A tender whose schedule is a list, not a table, on page 2. */
const LIST_TENDER = buildPdf([
  [[40, 60, 'General conditions of contract and other text that is not a schedule of any kind at all']],
  [
    [40, 60, 'List of premises covered by the service, with the quantity of each installation'],
    [40, 100, '1. Sha Tin Sports Ground, including the main stand and all changing rooms'],
    [40, 130, '2. Tai Po Swimming Pool, including the plant room and filtration building'],
  ],
]);

type Answers = Partial<Record<TenderStage, (request: { cacheKey: string }) => JsonValue>>;

/** A model that answers by stage and records each request. */
function fakeModel(answers: Answers) {
  const requests: { stage: TenderStage; cacheKey: string; images: number }[] = [];
  const call: TenderModelCaller = async (request) => {
    requests.push({ stage: request.stage, cacheKey: request.cacheKey, images: request.images.length });
    const answer = answers[request.stage];
    if (!answer) throw new Error(`Unexpected ${request.stage} request`);
    return request.schema.parse(answer(request));
  };
  return { call, requests };
}

const image = async () => Buffer.from('png');

describe('the free table parser', () => {
  it('offers to learn the structure or run Full AI extraction when no template fits, without any model request', async () => {
    const result = await extractTender(await pdfText(PREMISES_TENDER));

    expect(result.status).toBe('action_required');
    expect(result.locations).toEqual([]);
    expect(result.warnings).toContain(
      'Page 1, section 1: Choose Learn new structure (paid) to classify this section and infer a draft template, or run Full AI extraction (paid).',
    );
  });
});

describe('full AI extraction', () => {
  const row = (item: string, name: string, region: string | null = null) => ({
    item,
    name,
    region,
    structureId: null,
    parent: null,
    evidenceQuote: name,
    notes: [],
  });
  const read = (page: number, rows: ReturnType<typeof row>[], continuesAfter = false) => ({
    pages: [{ page, role: 'location_schedule', continuesBefore: false, continuesAfter, warnings: [], rows }],
  });
  const discovered = (start: number, end: number) => () => ({
    ranges: [{ start, end, reason: 'Schedule' }],
    inspectPages: [],
    rationale: `Pages ${start}-${end}`,
    warnings: [],
  });

  it('discovers, reads each page from its image alone, reads an empty page again and follows continuations', async () => {
    const { call, requests } = fakeModel({
      'tender-discovery': discovered(1, 1),
      'tender-discovery-refinement': discovered(1, 1),
      'tender-image-extraction': (request) =>
        request.cacheKey.includes(':image-extract-v1:1')
          ? read(1, [], true)
          : read(2, [row('1', 'Sha Tin Sports Ground'), row('2', 'Tai Po Swimming Pool')]),
    });

    const result = await discoverAndExtract({ pages: await pdfText(LIST_TENDER), call, image, sourceKey: 's' });

    expect(requests.map((r) => [r.cacheKey, r.images])).toEqual([
      ['s:discovery-v1', 0],
      ['s:discovery-refinement-v1', 0],
      ['s:image-extract-v1:1', 1],
      ['s:image-extract-v1:1:retry', 1],
      ['s:image-extract-v1:2', 1],
    ]);
    expect(result.selectedPages).toEqual([1, 2]);
    expect(result.locations.map((l) => [l.item, l.name, l.method, l.warnings])).toEqual([
      ['1', 'Sha Tin Sports Ground', 'llm-image-v1', []],
      ['2', 'Tai Po Swimming Pool', 'llm-image-v1', []],
    ]);
    expect(result.status).toBe('review_required');
    expect(result.warnings).toContain('Page 1: read again: no rows');
  });

  it('keeps the reading whose item numbers the page prints', async () => {
    const { call } = fakeModel({
      'tender-discovery': discovered(2, 2),
      'tender-discovery-refinement': discovered(2, 2),
      'tender-image-extraction': (request) =>
        request.cacheKey.endsWith(':retry')
          ? read(2, [row('1', 'Sha Tin Sports Ground'), row('2', 'Tai Po Swimming Pool')])
          : read(2, [row('Sha Tin Sports Ground', 'Sha Tin Sports Ground'), row('structureId:', 'Tai Po')]),
    });

    const result = await discoverAndExtract({ pages: await pdfText(LIST_TENDER), call, image, sourceKey: 's' });

    expect(result.locations.map((l) => l.item)).toEqual(['1', '2']);
    expect(result.warnings).toContain('Page 2: read again: item numbers not printed on the page');
  });

  it('stops on a budget failure instead of trying each page again', async () => {
    const { call, requests } = fakeModel({
      'tender-discovery': discovered(1, 2),
      'tender-discovery-refinement': discovered(1, 2),
      'tender-image-extraction': () => {
        throw new Error('Remaining API key budget cannot cover the conservative request bound.');
      },
    });

    const result = await discoverAndExtract({ pages: await pdfText(LIST_TENDER), call, image, sourceKey: 's' });

    // Both pages were already in flight; neither is read again.
    expect(requests.filter((r) => r.stage === 'tender-image-extraction')).toHaveLength(2);
    expect(result.failedPages).toEqual([1, 2]);
    expect(result.status).toBe('incomplete');
    expect(result.warnings).toContainEqual(expect.stringMatching(/^Stopped before further requests/));
  });
});

describe('checks of rows read from images', () => {
  /** A price-list page: item numbers centred between the two lines of their names. */
  const PRICE_LIST = buildPdf([
    [
      [40, 60, 'Item'],
      [90, 60, 'Region'],
      [160, 60, 'Name of Venue'],
      [160, 100, 'KF035 Footbridge across Salisbury'],
      [40, 110, '25'],
      [90, 110, 'KLN.'],
      [160, 120, 'opposite Shangri-La Hotel'],
      [160, 150, 'Biotect Centre Building 1,'],
      [40, 160, '26'],
      [90, 160, 'KLN.'],
      [160, 170, 'Hong Kong Science Park'],
    ],
  ]);

  it('matches each row to its own lines of native text', async () => {
    const [page] = await pdfText(PRICE_LIST);
    const texts = rowTexts(page!, ['25', '26', '99']);
    expect(texts[0]).toContain('Salisbury');
    expect(texts[0]).toContain('Shangri-La');
    expect(texts[1]).toContain('Biotect');
    expect(texts[1]).not.toContain('Salisbury');
    expect(texts[2]).toBeNull();
  });

  it('flags words the PDF does not print in the row, such as a corrected typo', async () => {
    const [page] = await pdfText(PRICE_LIST);
    const texts = rowTexts(page!, ['25', '26']);
    const rows = [
      { item: '25', name: 'KF035 Footbridge across Salisbury opposite Shangri-La Hotel' },
      { item: '26', name: 'Biotech Centre Building 1, Hong Kong Science Park' },
    ].map((r, i) =>
      checkImageRow(
        { ...r, region: 'KLN.', structureId: null, parent: null, evidenceQuote: '', notes: [] },
        page!,
        texts[i]!,
      ),
    );
    expect(rows[0]!.warnings).toEqual([]);
    expect(rows[1]!.warnings).toEqual(['Name words not in the PDF text of this row: biotech']);
    expect(wordsNotInText('Sha Tin 沙田', 'Sha Tin 沙田運動場')).toEqual([]);
  });

  it('spells a Region column as printed, carries a region heading onto the next page and clears other regions', async () => {
    const pages = await pdfText(
      buildPdf([
        [
          [40, 40, 'Price list for the monthly maintenance of public transport interchanges and termini'],
          [40, 60, 'Item'],
          [90, 60, 'Region'],
          [40, 100, '1'],
          [90, 100, 'KLN.'],
          [160, 100, 'Lok Fu Bus Terminus'],
        ],
        [
          [40, 40, 'Part A: routine preventive maintenance, fault attendance and associated works'],
          [40, 60, 'A1. New Territories East (NTE) Region:'],
          [40, 100, 'A1.1'],
          [90, 100, 'Prince of Wales Hospital'],
        ],
        [
          [40, 60, 'Schedule of rates for routine preventive maintenance, continued from the previous page'],
          [40, 100, 'A1.2'],
          [90, 100, 'Sha Tau Kok Border Control Point'],
          [40, 115, 'Unattended Venue'],
          [40, 130, 'A1.3'],
          [90, 130, 'Tai Po Hospital'],
        ],
      ]),
    );
    const location = (item: string, name: string, region: string, page: number) => ({
      item,
      name,
      region,
      structureId: null,
      department: null,
      category: null,
      pages: [page],
      method: 'llm-image-v1',
      warnings: [],
    });
    const read = [
      { page: pages[0]!, rows: [location('1', 'Lok Fu Bus Terminus', 'KLN,', 1)] },
      { page: pages[1]!, rows: [location('A1.1', 'Prince of Wales Hospital', 'New Territories East (NTE) Region', 2)] },
      {
        page: pages[2]!,
        rows: [
          location('A1.2', 'Sha Tau Kok Border Control Point', 'Sha Tau Kok', 3),
          location('A1.3', 'Tai Po Hospital', 'Unattended Venue', 3),
        ],
      },
    ];

    settleRegions(read);

    expect(read.flatMap((p) => p.rows.map((r) => [r.item, r.region, r.warnings]))).toEqual([
      ['1', 'KLN.', []],
      ['A1.1', 'New Territories East (NTE) Region', []],
      [
        'A1.2',
        'New Territories East (NTE) Region',
        [
          'Region "Sha Tau Kok" is not printed as a region on the page; cleared',
          'Region taken from the heading on page 2',
        ],
      ],
      [
        'A1.3',
        'New Territories East (NTE) Region',
        [
          'Region "Unattended Venue" is not printed as a region on the page; cleared',
          'Region taken from the heading on page 2',
        ],
      ],
    ]);
  });
});

describe('model output checks', () => {
  it('refuses invalid or oversized page ranges', () => {
    expect(rangePages([{ start: 2, end: 3, reason: '' }], 5)).toEqual([2, 3]);
    expect(() => rangePages([{ start: 3, end: 2, reason: '' }], 5)).toThrow('invalid physical page range');
    expect(() => rangePages([{ start: 1, end: 5, reason: '' }], 5, 4)).toThrow('exceeds the 4-page limit');
  });

  it('keeps both rows of a repeated item with different names, with a warning', () => {
    const row = {
      region: '',
      structureId: null,
      department: null,
      category: null,
      method: 'm',
      warnings: [],
      pages: [1],
    };
    const rows = dedupeRows([
      { ...row, item: '1', name: 'A' },
      { ...row, item: '1', name: 'A', pages: [2] },
      { ...row, item: '1', name: 'B' },
    ]);
    expect(rows.map((r) => [r.name, r.pages])).toEqual([
      ['A', [1, 2]],
      ['B', [1]],
    ]);
    expect(rows[1]!.warnings).toContain('Duplicate printed item with a different description; review grouping');
  });

  it('asks for a review against the image when a page has no native text', async () => {
    const [page] = await pdfText(buildPdf([[[40, 60, 'x']]]));
    const location = checkImageRow(
      {
        item: '1',
        name: 'Depot',
        region: null,
        structureId: null,
        parent: 'Section A',
        evidenceQuote: 'Depot',
        notes: [],
      },
      page!,
      null,
    );
    expect(location.warnings).toEqual([
      'Vision evidence requires review against source image',
      'Parent heading: Section A',
    ]);
  });
});
