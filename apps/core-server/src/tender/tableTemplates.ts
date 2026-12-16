import type { TableColumn, TableTemplate } from '@erp-ocr/schema';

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
      column('contractualCode', ['Item'], 0, 0.17),
      column('contractualName', ['Name of Venue'], 0.17, 0.538),
      column(null, ['Quantity'], 0.538, 0.61),
    ],
    layouts: [],
    itemPattern: '^A[12]\\.\\d+$',
    rowAlignment: 'center',
    edgePadding: 18,
    excludedRows: EXCLUDED_ROWS,
    regionRules: [
      { source: 'contractualCode', prefix: 'A1.', value: 'NTE' },
      { source: 'contractualCode', prefix: 'A2.', value: 'NTW' },
    ],
    headingRules: [],
    headerlessContinuation: true,
  },
  {
    id: 'infrastructure-venue',
    version: 1,
    title: 'Infrastructure venues (1144EM23T)',
    columns: [
      column('contractualCode', ['Item'], 0, 0.18),
      column(null, ['Structure'], 0.18, 0.28, true, '[HKN][FS]\\d'),
      column('region', ['Region'], 0.28, 0.36),
      column('contractualName', ['Name of Venue'], 0.36, 0.655),
      column(null, ['Unit Rate'], 0.655, 0.76),
    ],
    layouts: [
      {
        // Without it a Structure column falls into the venue name of "Venue only".
        title: 'Structure and venue',
        columns: [
          column('contractualCode', ['Item'], 0, 0.18),
          column(null, ['Structure'], 0.18, 0.28, true, '[HKN][FS]\\d'),
          column('contractualName', ['Name of Venue'], 0.28, 0.655),
          column(null, ['Unit Rate'], 0.655, 0.76),
        ],
      },
      {
        title: 'Region and venue',
        columns: [
          column('contractualCode', ['Item'], 0, 0.18),
          column('region', ['Region'], 0.18, 0.28),
          column('contractualName', ['Name of Venue'], 0.28, 0.655),
          column(null, ['Unit Rate'], 0.655, 0.76),
        ],
      },
      {
        title: 'Venue only',
        columns: [
          column('contractualCode', ['Item'], 0, 0.2),
          column('contractualName', ['Name of Venue'], 0.2, 0.628),
          column(null, ['Unit Rate'], 0.628, 0.76),
        ],
      },
    ],
    itemPattern: '^\\d{1,3}$',
    rowAlignment: 'center',
    edgePadding: 18,
    excludedRows: EXCLUDED_ROWS,
    regionRules: [],
    // As printed in 1144EM23T: "A1. Highways Department" above the table, "Footbridges" in the item column.
    headingRules: [
      { field: 'department', pattern: '^[A-Z]\\d+\\.\\s+(.+)$' },
      { field: 'region', pattern: '^(?:Hong Kong|Kowloon|New Territories(?: East| West)?) Region$' },
      { field: 'category', pattern: '^[A-Z][A-Za-z&/() -]*[A-Za-z)]$' },
    ],
    headerlessContinuation: true,
  },
];
