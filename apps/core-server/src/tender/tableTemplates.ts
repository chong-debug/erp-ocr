/** One column of a tender location table, ported from the SAIF OCR PoC `tableTemplateSchema`. */
export interface TableColumn {
  field: 'item' | 'name' | 'region' | 'structureId' | 'ignore';
  /** Header texts that identify the column. */
  headers: string[];
  required: boolean;
  /** Horizontal bounds as fractions of the page width. */
  left: number;
  right: number;
  /** Only text matching this pattern belongs to the column. */
  valuePattern: string | null;
}

/** The declarative layout of a tender location table; the free parser reads text-layer PDFs with the built-in ones. */
export interface TableTemplate {
  id: string;
  version: number;
  title: string;
  columns: TableColumn[];
  /** Alternative column layouts of the same table, tried after the primary columns. */
  layouts: { title: string; columns: TableColumn[] }[];
  /** Pattern of the item number that starts each row. */
  itemPattern: string;
  /** Whether row text is centred on the item number or starts at its line. */
  rowAlignment: 'center' | 'top';
  /** Vertical reach, in points, of the first and last row on a page. */
  edgePadding: number;
  /** Rows whose venue name contains one of these are totals, not locations. */
  excludedRows: string[];
  /** Region from an item-number prefix or from a section heading above the row. */
  regionRules: { source: 'item' | 'section'; prefix: string; value: string }[];
  /** A following page without headers may continue the table. */
  headerlessContinuation: boolean;
}

const column = (
  field: TableColumn['field'],
  headers: string[],
  left: number,
  right: number,
  required = true,
  valuePattern: string | null = null,
): TableColumn => ({ field, headers, left, right, required, valuePattern });

const EXCLUDED_ROWS = ['Sub total', 'Subtotal', 'Summary of', 'carried forward'];

/** Layouts of known tenders, copied from the PoC's built-in templates. */
export const BUILTIN_TEMPLATES: readonly TableTemplate[] = [
  {
    id: 'health-venue',
    version: 1,
    title: 'Health venues (2202EM24T)',
    columns: [
      column('item', ['Item'], 0, 0.17),
      column('name', ['Name of Venue'], 0.17, 0.538),
      column('ignore', ['Quantity'], 0.538, 0.61),
    ],
    layouts: [],
    itemPattern: '^A[12]\\.\\d+$',
    rowAlignment: 'center',
    edgePadding: 18,
    excludedRows: EXCLUDED_ROWS,
    regionRules: [
      { source: 'item', prefix: 'A1.', value: 'NTE' },
      { source: 'item', prefix: 'A2.', value: 'NTW' },
    ],
    headerlessContinuation: true,
  },
  {
    id: 'infrastructure-venue',
    version: 1,
    title: 'Infrastructure venues (1144EM23T)',
    columns: [
      column('item', ['Item'], 0, 0.18),
      column('structureId', ['Structure'], 0.18, 0.28, true, '[HKN][FS]\\d'),
      column('region', ['Region'], 0.28, 0.36),
      column('name', ['Name of Venue'], 0.36, 0.655),
      column('ignore', ['Unit Rate'], 0.655, 0.76),
    ],
    layouts: [
      {
        title: 'Region and venue',
        columns: [
          column('item', ['Item'], 0, 0.18),
          column('region', ['Region'], 0.18, 0.28),
          column('name', ['Name of Venue'], 0.28, 0.655),
          column('ignore', ['Unit Rate'], 0.655, 0.76),
        ],
      },
      {
        title: 'Venue only',
        columns: [
          column('item', ['Item'], 0, 0.2),
          column('name', ['Name of Venue'], 0.2, 0.628),
          column('ignore', ['Unit Rate'], 0.628, 0.76),
        ],
      },
    ],
    itemPattern: '^\\d{1,3}$',
    rowAlignment: 'center',
    edgePadding: 18,
    excludedRows: EXCLUDED_ROWS,
    regionRules: [],
    headerlessContinuation: true,
  },
];
