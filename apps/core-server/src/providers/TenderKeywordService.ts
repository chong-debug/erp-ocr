import { TenderKeywordRepository } from '@erp-ocr/db/core';
import type {
  TableTemplateBody,
  TenderColumnKeyword,
  TenderConfig,
  TenderKeyword,
  TenderKeywordRecord,
} from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';

import { DEFAULT_TENDER_CONFIG, DEFAULT_TENDER_KEYWORDS } from '../tender/tenderConfig';

/** Keywords that differ only in case or spacing are one keyword. */
const keyOf = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

const same = (a: TenderColumnKeyword, b: { key: string; column: string }) =>
  keyOf(a.text) === b.key && a.column === b.column;

/**
 * The tender keyword list, which replaces the SAIF OCR PoC's discovery keywords and template headers: each keyword is
 * a printed column header pointing to a location column. One list serves every contract. It is the built-in list
 * with the changes people and models made, each stored on its own, so a person's edit and a model's addition never
 * overwrite each other. A removed keyword stays removed: a model does not add it back.
 */
export class TenderKeywordService {
  @Inject() declare private tenderKeywordRepository: TenderKeywordRepository;

  async list(): Promise<TenderKeyword[]> {
    const changes = await this.tenderKeywordRepository.find({}, { sort: { createdAt: 1 } });
    const removed = changes.filter((c) => c.removed);
    const defaults = DEFAULT_TENDER_KEYWORDS.filter((k) => !removed.some((r) => same(k, r))).map(
      (k): TenderKeyword => ({ ...k, source: 'default' }),
    );
    const added = changes
      .filter((c) => !c.removed && !DEFAULT_TENDER_KEYWORDS.some((k) => same(k, c)))
      .map((c): TenderKeyword => ({ text: c.text, column: c.column, source: c.source }));
    return [...defaults, ...added];
  }

  /** What a job runs with: the current keywords, and whether the upload chose auto-extract. */
  async config(autoExtract: boolean): Promise<TenderConfig> {
    const keywords = (await this.list()).map(({ text, column }) => ({ text, column }));
    return { ...DEFAULT_TENDER_CONFIG, keywords, autoExtract };
  }

  /** Add a person's keyword, or list a removed one again. */
  async add(keyword: TenderColumnKeyword): Promise<TenderKeyword[]> {
    const key = keyOf(keyword.text);
    await this.tenderKeywordRepository.updateOne(
      { key, column: keyword.column },
      {
        $set: { removed: false, updatedAt: new Date() },
        $setOnInsert: { text: keyword.text.trim(), source: 'user', createdAt: new Date() },
      },
      { upsert: true },
    );
    return this.list();
  }

  async remove(keyword: TenderColumnKeyword): Promise<TenderKeyword[]> {
    const key = keyOf(keyword.text);
    await this.tenderKeywordRepository.updateOne(
      { key, column: keyword.column },
      {
        $set: { removed: true, updatedAt: new Date() },
        $setOnInsert: { text: keyword.text.trim(), source: 'user', createdAt: new Date() },
      },
      { upsert: true },
    );
    return this.list();
  }

  /**
   * Add the column headers of a template a model learned, each to the column it named, so the next tender with the
   * same headers parses for free. Keywords already listed or removed are left as they are.
   */
  async addLearned(template: TableTemplateBody): Promise<void> {
    const columns = [...template.columns, ...template.layouts.flatMap((l) => l.columns)];
    for (const { field, headers } of columns) {
      // A column that is not read fills no field, so its headers are no keywords.
      if (field === null) continue;
      for (const header of headers) {
        const key = keyOf(header);
        if (!key || DEFAULT_TENDER_KEYWORDS.some((k) => same(k, { key, column: field }))) continue;
        await this.tenderKeywordRepository.updateOne(
          { key, column: field },
          {
            $setOnInsert: {
              text: header.trim(),
              source: 'ai',
              removed: false,
              createdAt: new Date(),
              updatedAt: new Date(),
            } satisfies Partial<TenderKeywordRecord>,
          },
          { upsert: true },
        );
      }
    }
  }
}
