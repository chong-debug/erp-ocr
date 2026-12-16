import { APICallError } from 'ai';
import { describe, expect, it } from 'vitest';

import { noResponse } from '../../src/jobs/tenderExtraction';
import { extractTender } from '../../src/tender/extractTender';
import { pdfText } from '../../src/tender/pdfText';
import { continuityWarnings, mergeLocations, structureIds } from '../../src/tender/tenderTable';
import { HEALTH_VENUE_TENDER, PLAIN_PDF } from '../fixtures/tenderPdf';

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

  it('asks for review when no schedule page is found', async () => {
    const result = await extractTender(await pdfText(PLAIN_PDF));

    expect(result.status).toBe('action_required');
    expect(result.locations).toEqual([]);
    expect(result.warnings).toContain(
      'No schedule pages found by keyword. Run Full AI extraction (paid) to let a model find them.',
    );
  });

  it('flags duplicate items with different names and numbering gaps', () => {
    const row = { region: '', structureId: null, method: 'm', warnings: [] };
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
