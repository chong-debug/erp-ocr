import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { ContractualLocation } from './ContractualLocation';

/**
 * The `ContractualLocation` fields a printed tender column can fill: the Contractual locations table's columns from left
 * to right, then the fields it does not show. Taken from the schema, so a column always names one of its fields.
 */
export const TENDER_COLUMN_FIELDS = ContractualLocation.keyof().extract([
  'contractualCode',
  'contractualName',
  'department',
  'region',
  'mailTo',
  'mailCc',
  'defaultInspectionTeam',
  'defaultEmergencyCallTeam',
  'address',
]).options;

/** One column of a tender location table, ported from the SAIF OCR PoC `tableTemplateSchema`. */
export const TableColumn = z.strictObject({
  /** The `ContractualLocation` field the column fills; null for a printed column that is not read, such as a rate. */
  field: z.enum(TENDER_COLUMN_FIELDS).nullable(),
  /** Header texts that identify the column. */
  headers: z.array(z.string().min(1).max(120)).max(15),
  required: z.boolean(),
  /** Horizontal bounds as fractions of the page width. */
  left: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
  /** Only text matching this pattern belongs to the column. */
  valuePattern: z.string().max(160).nullable(),
});
export type TableColumn = z.infer<typeof TableColumn>;

/**
 * The declarative layout of a tender location table, without its identity: what a model returns when it learns a
 * table, and what a person edits. The free parser reads text-layer PDFs with these.
 */
export const TableTemplateBody = z.strictObject({
  title: z.string().min(1).max(160),
  columns: z.array(TableColumn).min(2).max(20),
  /** Alternative column layouts of the same table, tried after the primary columns. */
  layouts: z
    .array(z.strictObject({ title: z.string().min(1).max(120), columns: z.array(TableColumn).min(2).max(20) }))
    .max(10),
  /** Pattern of the item number that starts each row. */
  itemPattern: z.string().min(1).max(160),
  /** Whether row text is centred on the item number or starts at its line. */
  rowAlignment: z.enum(['center', 'top']),
  /** Vertical reach, in points, of the first and last row on a page. */
  edgePadding: z.number().min(1).max(80),
  /** Rows whose venue name contains one of these are totals, not locations. */
  excludedRows: z.array(z.string().min(1).max(120)).max(30),
  /** Region from an item-number prefix or from a section heading above the row. */
  regionRules: z
    .array(
      z.strictObject({
        source: z.enum(['contractualCode', 'section']),
        prefix: z.string().min(1).max(120),
        value: z.string().max(80),
      }),
    )
    .max(30),
  /**
   * Section headings that fill saferp's `department`, `category` and `region` columns of the rows below them, carried
   * from page to page until the next heading of the same field. Each `pattern` is tested on a whole printed line; its
   * first capture group, or else the line, is the value. Rules are tried in order. Department and region headings may
   * be any line without an item number; a category heading must sit above the first row of the page or start in the
   * item column, because a category pattern cannot tell a heading from a wrapped venue name. A new department clears
   * the category.
   */
  headingRules: z
    .array(z.strictObject({ field: z.enum(['department', 'category', 'region']), pattern: z.string().min(1).max(160) }))
    .max(20),
  /** A following page without headers may continue the table. */
  headerlessContinuation: z.boolean(),
});
export type TableTemplateBody = z.infer<typeof TableTemplateBody>;

/** Patterns with nested repetition, back-references or look-arounds; templates hold simple patterns only. */
const UNSAFE_PATTERN = /\([^)]*[+*{][^)]*\)[+*{]|\\[1-9]|\(\?[=!<]/;

/**
 * Why a template cannot be parsed with, after the PoC's `validateTemplate`: each layout needs exactly one
 * contractual code and one contractual name column, at most one of each other location column, a required column with headers, ordered columns that do
 * not overlap, and simple valid patterns.
 */
export function templateProblems(template: TableTemplateBody): string[] {
  const problems: string[] = [];
  for (const layout of [template, ...template.layouts]) {
    for (const field of ['contractualCode', 'contractualName'] as const) {
      if (layout.columns.filter((c) => c.field === field).length !== 1) {
        problems.push(`${layout.title}: needs exactly one ${field} column.`);
      }
    }
    for (const field of new Set(layout.columns.map((c) => c.field))) {
      if (field === 'contractualCode' || field === 'contractualName' || field === null) continue;
      if (layout.columns.filter((c) => c.field === field).length > 1)
        problems.push(`${layout.title}: duplicate ${field} column.`);
    }
    if (!layout.columns.some((c) => c.required && c.headers.length)) {
      problems.push(`${layout.title}: needs a required column with headers.`);
    }
    const columns = [...layout.columns].sort((a, b) => a.left - b.left);
    if (columns.some((c, i) => c.left >= c.right || (i > 0 && c.left < columns[i - 1].right))) {
      problems.push(`${layout.title}: column bounds must be ordered and must not overlap.`);
    }
    const patterns = [
      template.itemPattern,
      ...layout.columns.flatMap((c) => (c.valuePattern ? [c.valuePattern] : [])),
      ...template.headingRules.map((r) => r.pattern),
    ];
    for (const pattern of patterns) {
      if (UNSAFE_PATTERN.test(pattern)) problems.push(`Unsupported pattern ${pattern}: use simple patterns.`);
      else {
        try {
          new RegExp(pattern, 'i');
        } catch {
          problems.push(`Invalid pattern ${pattern}.`);
        }
      }
    }
  }
  return [...new Set(problems)];
}

/** A template with its identity, checked by `templateProblems`. */
export const TableTemplate = TableTemplateBody.extend({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_.-]+$/)
    .max(120),
  version: z.number().int().positive(),
}).superRefine((template, ctx) => {
  for (const message of templateProblems(template)) ctx.addIssue({ code: 'custom', message });
});
export type TableTemplate = z.infer<typeof TableTemplate>;

/**
 * Where a stored template came from: the job and the page section a model learned it from. Re-running the job reuses
 * the stored draft instead of saving it again.
 */
export const TenderTemplateSource = z.object({
  jobId: z.string(),
  /** Names the job's files, as the response cache does. */
  sourceKey: z.string(),
  page: z.number().int().positive(),
  section: z.number().int().positive(),
});
export type TenderTemplateSource = z.infer<typeof TenderTemplateSource>;

/**
 * A learned table template, after the PoC's template registry. A model learns it as a draft of a contract; when it
 * reads the section it was learned from, the job approves it for that contract and the parser uses it from then on.
 * A model never changes a stored version.
 */
export const TenderTableTemplate = z.object({
  _id: objectId(),
  templateId: z.string(),
  version: z.number().int().positive(),
  /** The contract the template belongs to; null once approved for every contract. */
  contractId: objectId().nullable(),
  status: z.enum(['draft', 'approved']),
  template: TableTemplate,
  source: TenderTemplateSource.nullable(),
  createdBy: objectId().nullable(),
  approvedAt: z.date().nullable(),
  approvedBy: objectId().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type TenderTableTemplate = z.infer<typeof TenderTableTemplate>;

/** The location column a keyword points to; `ignore` marks a column of the table that is not read, such as a rate. */
export const TenderKeywordColumn = z.enum(TENDER_COLUMN_FIELDS);
export type TenderKeywordColumn = z.infer<typeof TenderKeywordColumn>;

/** A printed column header and the location column it names. */
export const TenderColumnKeyword = z.strictObject({
  text: z.string().trim().min(1).max(120),
  column: TenderKeywordColumn,
});
export type TenderColumnKeyword = z.infer<typeof TenderColumnKeyword>;

/** A keyword of the list as people see it: built in, added by a person, or learned by a model from a table. */
export const TenderKeyword = TenderColumnKeyword.extend({ source: z.enum(['default', 'user', 'ai']) });
export type TenderKeyword = z.infer<typeof TenderKeyword>;

/**
 * A change to the built-in keyword list: an added keyword, or a removed one (`removed`). The list is the built-in
 * keywords with these changes, so adding and removing never overwrite another change. `key` is the normalized text.
 */
export const TenderKeywordRecord = z.object({
  _id: objectId(),
  key: z.string(),
  text: z.string(),
  column: TenderKeywordColumn,
  source: z.enum(['user', 'ai']),
  removed: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type TenderKeywordRecord = z.infer<typeof TenderKeywordRecord>;

/**
 * What a job parses with, after the PoC's `tenderConfigSchema`; each job keeps a copy. `keywords` find the schedule
 * pages and give the templates their column headers. The thresholds and page limit are fixed defaults.
 */
export const TenderConfig = z.strictObject({
  keywords: z.array(TenderColumnKeyword).max(500),
  /**
   * Paid, chosen at upload: the job also has a model find schedule pages no keyword finds, learn tables no template
   * fits and read schedules that are not tables, without asking.
   */
  autoExtract: z.boolean(),
  /** Lowest template score that is accepted. */
  minimumScore: z.number().min(0.5).max(1),
  /** Two templates closer than this are ambiguous, so neither is used. */
  tieMargin: z.number().min(0.01).max(0.5),
  /** Schedules longer than this are refused. */
  maxPages: z.number().int().min(1).max(80),
});
export type TenderConfig = z.infer<typeof TenderConfig>;
