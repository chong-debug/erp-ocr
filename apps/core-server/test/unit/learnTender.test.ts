import type { TableTemplate, TableTemplateBody } from '@erp-ocr/schema';
import { describe, expect, it } from 'vitest';

import { extractTender, type TenderModelSteps } from '../../src/tender/extractTender';
import { pdfText } from '../../src/tender/pdfText';
import { BUILTIN_TEMPLATES } from '../../src/tender/tableTemplates';
import type { TenderModelRequest, TenderStage } from '../../src/tender/tenderAi';
import { DEFAULT_TENDER_CONFIG } from '../../src/tender/tenderConfig';
import { applyKeywords, discoverTablePages, rankTemplates } from '../../src/tender/tenderTable';
import { DIVISION_TENDER, HEALTH_VENUE_TENDER, PLAIN_PDF, PREMISES_TENDER } from '../fixtures/tenderPdf';

const column = (
  field: TableTemplateBody['columns'][number]['field'],
  headers: string[],
  left: number,
  right: number,
) => ({
  field,
  headers,
  required: field !== null,
  left,
  right,
  valuePattern: null,
});

/** What a model would learn from `PREMISES_TENDER`: No. at x 40, Premises at 120, Quantity at 330 of 595 points. */
const PREMISES_TEMPLATE: TableTemplateBody = {
  title: 'Premises list',
  columns: [
    column('contractualCode', ['No.'], 0.05, 0.19),
    column('contractualName', ['Premises'], 0.19, 0.5),
    column(null, ['Quantity'], 0.5, 0.7),
  ],
  layouts: [],
  itemPattern: '^P\\d+$',
  rowAlignment: 'center',
  edgePadding: 20,
  excludedRows: [],
  regionRules: [],
  headingRules: [],
  headerlessContinuation: false,
};

/** A model caller answering each stage from `answers`, recording the requests; a stage without an answer throws. */
function models(answers: Partial<Record<TenderStage, unknown>>) {
  const stages: TenderStage[] = [];
  const drafts: TableTemplate[] = [];
  const steps: TenderModelSteps = {
    call: async <T>(request: TenderModelRequest<T>) => {
      stages.push(request.stage);
      const answer = answers[request.stage];
      if (answer instanceof Error) throw answer;
      if (answer === undefined) throw new Error(`No answer for ${request.stage}`);
      return request.schema.parse(answer);
    },
    image: async () => Buffer.from('png'),
    sourceKey: 'test-source',
    saveDraft: async (template, source) => {
      const draft = { ...template, id: `learned-${source.page}-${source.section}`, version: 1 };
      drafts.push(draft);
      return draft;
    },
  };
  return { steps, stages, drafts };
}

const learned = (template: TableTemplateBody | null, kind: 'table' | 'non_table' | 'uncertain' = 'table') => ({
  kind,
  reason: `Section classified as ${kind}`,
  template,
  warnings: [],
});

describe('PoC template learning', () => {
  it('makes no model request when parsing without auto extract', async () => {
    const { steps, stages } = models({});
    const result = await extractTender(await pdfText(PREMISES_TENDER), { models: steps });

    expect(stages).toEqual([]);
    expect(result.status).toBe('action_required');
    expect(result.sections).toMatchObject([{ page: 1, kind: 'uncertain', templateId: null }]);
  });

  it('learns a draft template for a table no template fits and parses its rows with it', async () => {
    const { steps, stages, drafts } = models({ 'tender-schema-learning': learned(PREMISES_TEMPLATE) });
    const result = await extractTender(await pdfText(PREMISES_TENDER), { action: 'learn', models: steps });

    expect(stages).toEqual(['tender-schema-learning']);
    expect(drafts.map((d) => d.id)).toEqual(['learned-1-1']);
    expect(result.status).toBe('review_required');
    expect(result.locations.map(({ item, name, method }) => ({ item, name, method }))).toEqual([
      { item: 'P1', name: 'Kwai Chung Depot', method: 'table-schema:learned-1-1@1' },
      { item: 'P2', name: 'Tsuen Wan Depot', method: 'table-schema:learned-1-1@1' },
    ]);
    expect(result.sections).toMatchObject([{ kind: 'table', templateId: 'learned-1-1', draft: true, rows: 2 }]);
    expect(result.draftTemplates).toEqual([{ templateId: 'learned-1-1', version: 1 }]);
  });

  it('learns without being asked when auto extract is on', async () => {
    const { steps, stages } = models({ 'tender-schema-learning': learned(PREMISES_TEMPLATE) });
    const result = await extractTender(await pdfText(PREMISES_TENDER), {
      config: { ...DEFAULT_TENDER_CONFIG, autoExtract: true },
      models: steps,
    });

    expect(stages).toEqual(['tender-schema-learning']);
    expect(result.locations).toHaveLength(2);
  });

  it('keeps a learned template that does not fit the page as a draft to correct, without rows', async () => {
    const misplaced = {
      ...PREMISES_TEMPLATE,
      columns: [column('contractualCode', ['No.'], 0.6, 0.7), column('contractualName', ['Premises'], 0.7, 0.9)],
    };
    const { steps, drafts } = models({ 'tender-schema-learning': learned(misplaced) });
    const result = await extractTender(await pdfText(PREMISES_TENDER), { action: 'learn', models: steps });

    expect(drafts).toHaveLength(1);
    expect(result.status).toBe('action_required');
    expect(result.locations).toEqual([]);
    expect(result.warnings).toContain(
      'Page 1, section 1: Inferred draft does not match source columns; edit and preview it before approval.',
    );
  });

  it('asks before reading a schedule that is not a table, and reads it with direct extraction', async () => {
    const nonTable = learned(null, 'non_table');
    const asked = models({ 'tender-schema-learning': nonTable });
    const learnOnly = await extractTender(await pdfText(PREMISES_TENDER), { action: 'learn', models: asked.steps });

    expect(asked.stages).toEqual(['tender-schema-learning']);
    expect(learnOnly.status).toBe('action_required');
    expect(learnOnly.nonTablePages).toEqual([1]);
    expect(learnOnly.warnings).toContain(
      'Page 1, section 1: Non-table schedule: allow direct extraction (paid) to continue.',
    );

    const direct = models({
      'tender-schema-learning': nonTable,
      'tender-direct-extraction': {
        pages: [
          {
            page: 1,
            role: 'location_schedule',
            rows: [
              {
                item: 'P1',
                name: 'Kwai Chung Depot',
                region: null,
                structureId: null,
                parent: null,
                evidenceQuote: 'P1 Kwai Chung Depot',
                notes: [],
              },
            ],
            continuesBefore: false,
            continuesAfter: false,
            warnings: [],
          },
        ],
      },
    });
    const read = await extractTender(await pdfText(PREMISES_TENDER), { action: 'direct', models: direct.steps });

    expect(direct.stages).toEqual(['tender-schema-learning', 'tender-direct-extraction']);
    expect(read.locations.map(({ item, name, method }) => ({ item, name, method }))).toEqual([
      { item: 'P1', name: 'Kwai Chung Depot', method: 'llm-direct-v1' },
    ]);
    expect(read.sections).toMatchObject([{ kind: 'non_table', rows: 1 }]);
  });

  it('has the discovery model find schedule pages when no keyword finds one', async () => {
    const { steps, stages } = models({
      'tender-discovery': {
        ranges: [{ start: 1, end: 1, reason: 'Only page' }],
        inspectPages: [],
        rationale: 'The only page.',
        warnings: [],
      },
      'tender-schema-learning': learned(null, 'uncertain'),
    });
    const result = await extractTender(await pdfText(PLAIN_PDF), { action: 'learn', models: steps });

    expect(stages).toEqual(['tender-discovery', 'tender-schema-learning']);
    expect(result.selectedPages).toEqual([1]);
    expect(result.warnings).toContain('AI discovery: The only page.');
    expect(result.status).toBe('action_required');
  });

  it('fails the page and stops further model steps when learning fails, but ends the run on a budget failure', async () => {
    const failing = models({ 'tender-schema-learning': new Error('Model returned malformed JSON') });
    const result = await extractTender(await pdfText(PREMISES_TENDER), { action: 'learn', models: failing.steps });

    expect(result.status).toBe('incomplete');
    expect(result.failedPages).toEqual([1]);
    expect(result.warnings).toContain(
      'Page 1, section 1: Schema learning or extraction failed: Model returned malformed JSON',
    );

    const broke = models({ 'tender-schema-learning': new Error('OpenRouter budget exceeded') });
    await expect(
      extractTender(await pdfText(PREMISES_TENDER), { action: 'learn', models: broke.steps }),
    ).rejects.toThrow('budget exceeded');
  });
});

describe('column keywords', () => {
  it('give the templates their column headers', async () => {
    const pages = await pdfText(HEALTH_VENUE_TENDER);
    expect((await extractTender(pages)).locations).toHaveLength(4);

    // Without a venue-name keyword no page is a schedule and no template finds its name column.
    const keywords = DEFAULT_TENDER_CONFIG.keywords.filter((k) => k.text !== 'Name of Venue');
    const unnamed = await extractTender(pages, { config: { ...DEFAULT_TENDER_CONFIG, keywords } });
    expect(unnamed.locations).toHaveLength(0);
    expect(unnamed.status).toBe('action_required');
    expect(rankTemplates(pages[0]!, applyKeywords(BUILTIN_TEMPLATES, keywords)).every((r) => !r.compatible)).toBe(true);
  });

  it('find schedule pages with a schedule phrase and a rate phrase, such as Quantity', async () => {
    const pages = await pdfText(PREMISES_TENDER);
    expect(discoverTablePages(pages, BUILTIN_TEMPLATES, DEFAULT_TENDER_CONFIG)).toEqual([1]);

    const keywords = [...DEFAULT_TENDER_CONFIG.keywords, { text: 'Premises', column: 'contractualName' as const }];
    const name = applyKeywords(BUILTIN_TEMPLATES, keywords)[0]!.columns.find((c) => c.field === 'contractualName');
    expect(name?.headers).toEqual(['Name of Venue', '地點', '處所', 'Premises']);
  });

  it('read Division and Recipients columns into each location', async () => {
    // Premises at x 120, Division at 260, Recipients at 360 and Quantity at 500 of 595 points.
    const template: TableTemplate = {
      ...PREMISES_TEMPLATE,
      id: 'division',
      version: 1,
      columns: [
        column('contractualCode', ['No.'], 0.05, 0.19),
        column('contractualName', ['Premises'], 0.19, 0.43),
        column('department', ['Section'], 0.43, 0.6),
        { ...column('mailTo', ['Recipients'], 0.6, 0.83), required: false },
        column(null, ['Quantity'], 0.83, 0.98),
      ],
    };
    const keywords = [
      ...DEFAULT_TENDER_CONFIG.keywords,
      { text: 'No.', column: 'contractualCode' as const },
      { text: 'Premises', column: 'contractualName' as const },
      { text: 'Recipients', column: 'mailTo' as const },
    ];
    // The department column takes the Division keyword in place of its own header.
    const result = await extractTender(await pdfText(DIVISION_TENDER), {
      templates: [template],
      config: { ...DEFAULT_TENDER_CONFIG, keywords },
    });
    expect(result.locations).toMatchObject([
      { item: 'P1', name: 'Kwai Chung Depot', department: 'Water Supplies', cells: { mailTo: 'kc@example.com' } },
      { item: 'P2', name: 'Tsuen Wan Depot', department: 'Drainage Services', cells: { mailTo: 'Depot office' } },
    ]);
  });
});
