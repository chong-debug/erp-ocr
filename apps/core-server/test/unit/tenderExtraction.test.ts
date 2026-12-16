import { APICallError } from 'ai';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import { noResponse, toDraftLocation } from '../../src/jobs/tenderExtraction';
import { extractTender, pageReasons } from '../../src/tender/extractTender';
import { pdfText } from '../../src/tender/pdfText';
import { continuityWarnings, MIXED_NAME_WARNING, mergeLocations, structureIds } from '../../src/tender/tenderTable';
import { HEALTH_VENUE_TENDER, INFRASTRUCTURE_TENDER, PLAIN_PDF, UNREADABLE_PAGE_TENDER } from '../fixtures/tenderPdf';

describe('tender extraction', () => {
  it('reads table rows, item-prefix regions and a headerless continuation page', async () => {
    const pages = await pdfText(HEALTH_VENUE_TENDER);
    expect(pages).toHaveLength(2);

    const result = await extractTender(pages);

    expect(result.selectedPages).toEqual([1, 2]);
    expect(result.status).toBe('review_required');
    expect(result.locations.map(({ item, name, region, pages }) => ({ item, name, region, pages }))).toEqual([
      { item: 'A1.1', name: 'Kwai Chung Clinic', region: 'NTE', pages: [1] },
      { item: 'A1.2', name: 'Tsuen Wan Clinic', region: 'NTE', pages: [1] },
      { item: 'A2.1', name: 'Yuen Long Clinic', region: 'NTW', pages: [1] },
      { item: 'A2.2', name: 'Sheung Shui Clinic', region: 'NTW', pages: [2] },
    ]);
    expect(result.locations[0].method).toBe('table-schema:health-venue@1');
    expect(result.locations[3].warnings).toContain(
      'Headerless continuation inferred from the preceding page; review column alignment',
    );
  });

  it('reads saferp department, category and region from section headings, carried across pages', async () => {
    const result = await extractTender(await pdfText(INFRASTRUCTURE_TENDER));

    expect(result.selectedPages).toEqual([1, 2, 3]);
    expect(result.status).toBe('review_required');
    expect(result.pagesNeedingAi).toEqual([]);
    expect(result.warnings).toContain(
      'Page 3, section 1: Summary page without a location table; nothing read from it.',
    );
    const department = 'Highways Department';
    expect(
      result.locations.map(({ item, structureId, name, region, category, warnings }) => ({
        item,
        structureId,
        name,
        region,
        department,
        category,
        warnings,
      })),
    ).toEqual([
      {
        item: '1',
        structureId: null,
        name: 'HF037 Footbridge at Connaught Road',
        region: 'Hong Kong Region',
        department,
        category: 'Footbridges',
        warnings: [],
      },
      {
        item: '2',
        structureId: null,
        name: 'HF069 Footbridge across Causeway Road near Shelter Street',
        region: 'Hong Kong Region',
        department,
        category: 'Footbridges',
        warnings: [],
      },
      {
        item: '3',
        structureId: null,
        name: 'KF118 Footbridge at Sham Mong Road and Hoi Fai Road',
        region: 'Kowloon Region',
        department,
        category: 'Footbridges',
        warnings: ['Region taken from the heading on page 1'],
      },
      {
        item: '4',
        structureId: null,
        name: 'KS012 Subway under Nathan Road',
        region: 'Kowloon Region',
        department,
        category: 'Subways',
        warnings: ['Region taken from the heading on page 1'],
      },
    ]);
    expect(result.locations.every((l) => l.department === department)).toBe(true);
    expect(result.locations[0].method).toBe('table-schema:infrastructure-venue@1');
  });

  it('marks a page for Full AI extraction when a row has no name or a name holds another column', async () => {
    const result = await extractTender(await pdfText(UNREADABLE_PAGE_TENDER));

    expect(result.status).toBe('action_required');
    expect(result.locations.map((l) => l.item)).toEqual(['1', '3']);
    expect(result.locations[1].warnings).toContain(MIXED_NAME_WARNING);
    expect(result.pagesNeedingAi).toEqual([
      {
        page: 1,
        reasons: [
          'no venue name for items 2',
          "venue names may hold another column's text (items 3)",
          'item numbers skip within the page',
        ],
      },
    ]);
  });

  it('finds no reason on clean rows of one page', () => {
    const row = { region: 'H.K.', structureId: null, department: null, category: null, method: 'm', pages: [1] };
    expect(
      pageReasons([
        { ...row, item: '1', name: 'Pier', warnings: [] },
        { ...row, item: '2', name: 'Bridge', warnings: [] },
      ]),
    ).toEqual([]);
  });

  it('asks for review when no schedule page is found', async () => {
    const result = await extractTender(await pdfText(PLAIN_PDF));

    expect(result.status).toBe('action_required');
    expect(result.locations).toEqual([]);
    expect(result.warnings).toContain(
      'No schedule pages selected. Adjust discovery keywords, choose pages, learn the structure (paid) or run Full AI extraction (paid).',
    );
  });

  it('flags duplicate items with different names and numbering gaps', () => {
    const row = { region: '', structureId: null, department: null, category: null, method: 'm', warnings: [] };
    const merged = mergeLocations([
      { ...row, item: '1', name: 'Pier', pages: [1] },
      { ...row, item: '1', name: 'Pier A', pages: [2] },
      { ...row, item: '4', name: 'Bridge', pages: [2] },
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0].pages).toEqual([1, 2]);
    expect(merged[0].warnings).toEqual(['Same tender item has differing extracted descriptions']);
    expect(continuityWarnings(merged)).toEqual(['Item sequence gap: 1 to 4; check source coverage']);
  });

  it('normalizes structure identifiers', () => {
    expect(structureIds('Footbridge HF012 near KS34A and hf12')).toEqual(['HF12', 'KS34A']);
  });
});

describe('model failures with no answer', () => {
  const apiError = (statusCode: number | undefined) =>
    new APICallError({ message: 'failed', url: 'https://openrouter.ai', requestBodyValues: {}, statusCode });

  it('counts timeouts, network failures and overloaded providers, but not refusals or budget failures', () => {
    expect(noResponse(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toBe(true);
    expect(noResponse(apiError(undefined))).toBe(true);
    expect(noResponse(apiError(429))).toBe(true);
    expect(noResponse(apiError(503))).toBe(true);
    expect(noResponse(apiError(400))).toBe(false);
    expect(noResponse(new Error('Remaining API key budget cannot cover the request.'))).toBe(false);
  });
});

describe('draft locations', () => {
  const file = new ObjectId();
  const draftOf = (cells: Parameters<typeof toDraftLocation>[2]['cells']) =>
    toDraftLocation(
      { contractId: new ObjectId(), jobId: 'job-1' },
      'C1',
      {
        item: 'P1',
        name: 'Kwai Chung Depot',
        region: '',
        structureId: null,
        department: null,
        category: null,
        pages: [1],
        method: 'table-schema:test@1',
        warnings: [],
        cells,
      },
      new Map([[1, { file, page: 1 }]]),
    );

  it('fill the address and keep the printed Recipients, CC and teams in the raw row', () => {
    const draft = draftOf({
      address: '1 Kwai Chung Road 葵涌道1號',
      mailTo: 'kc@example.com; Ops <ops@example.com>',
      mailCc: 'kc@example.com',
      defaultInspectionTeam: 'Team A',
      defaultEmergencyCallTeam: 'Night Team',
    });
    expect(draft).toMatchObject({
      address: { address1: '1 Kwai Chung Road', chiAddress1: '葵涌道1號' },
      // saferp contact and team IDs; erp-ocr has none to link.
      mailTo: [],
      mailCc: [],
      defaultInspectionTeam: null,
      defaultEmergencyCallTeam: null,
      warnings: [],
    });
    expect(draft.rawData).toMatchObject({
      address: '1 Kwai Chung Road 葵涌道1號',
      mailTo: 'kc@example.com; Ops <ops@example.com>',
      mailCc: 'kc@example.com',
      defaultInspectionTeam: 'Team A',
      defaultEmergencyCallTeam: 'Night Team',
    });
  });

  it('warn when a Recipients cell holds no email address', () => {
    const draft = draftOf({ mailTo: 'Depot office' });
    expect(draft.warnings).toEqual(['Recipients printed without an email address: Depot office']);
  });
});
