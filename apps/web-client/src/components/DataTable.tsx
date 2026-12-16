import { useLingui } from '@lingui/react/macro';
import { Fragment, type ReactNode, useState } from 'react';

import { buttonClass } from './buttonStyles';

/** One table column: a stable id, its header and how to render a row's cell. */
export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  /** Lets people sort by this column; the page decides what sorting means. */
  sortable?: boolean;
  /** Plain-text name for the column toggle when the header is not text. */
  label?: string;
  /** Column width in pixels, as the dashboard's column `size`. */
  size?: number;
  /** False keeps the column out of the column toggle, as the dashboard's `enableHiding: false`. */
  hideable?: boolean;
}

export interface DataTableSort {
  id: string;
  desc: boolean;
}

/** The table's sort as an API `SortSpec`; a column the API cannot sort by sends no sort. */
export function toSortSpec<TField extends string>(
  sort: DataTableSort | undefined,
  fields: readonly TField[],
): [TField, 1 | -1][] | undefined {
  const field = fields.find((candidate) => candidate === sort?.id);
  return field && sort ? [[field, sort.desc ? -1 : 1]] : undefined;
}

export interface DataTablePaging {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}

/**
 * Column-driven table, the counterpart of the dashboard's `DataTable`. Sorting and paging are reported to the page,
 * which fetches accordingly; selection, expanded rows and hidden columns are kept here or by the page.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
  loading,
  maxHeight = 'max-h-96',
  sort,
  onSortChange,
  selection,
  onSelectionChange,
  renderSubRow,
  canExpand,
  columnToggle,
  toolbar,
  total,
  paging,
}: {
  columns: DataTableColumn<T>[];
  rows: readonly T[] | undefined;
  rowKey: (row: T) => string;
  empty?: ReactNode;
  loading?: boolean;
  maxHeight?: string;
  sort?: DataTableSort;
  onSortChange?: (sort: DataTableSort | undefined) => void;
  selection?: ReadonlySet<string>;
  onSelectionChange?: (selection: Set<string>) => void;
  renderSubRow?: (row: T) => ReactNode;
  /** Rows that cannot expand show a disabled toggle; every row can expand by default. */
  canExpand?: (row: T) => boolean;
  columnToggle?: boolean;
  toolbar?: ReactNode;
  total?: ReactNode;
  paging?: DataTablePaging;
}) {
  const { t } = useLingui();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const visible = columns.filter((column) => !hidden.has(column.id));
  const keys = rows?.map(rowKey) ?? [];
  const allSelected = !!selection && keys.length > 0 && keys.every((key) => selection.has(key));
  const span = visible.length + (selection ? 1 : 0) + (renderSubRow ? 1 : 0);

  const toggle = (set: ReadonlySet<string>, key: string) => {
    const next = new Set(set);
    if (!next.delete(key)) next.add(key);
    return next;
  };
  // Ascending, then descending, then the page's default order.
  const nextSort = (id: string): DataTableSort | undefined =>
    sort?.id !== id ? { id, desc: false } : sort.desc ? undefined : { id, desc: true };

  const showToolbar = toolbar || total !== undefined || columnToggle;
  return (
    <div>
      {showToolbar && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-fg-muted">{total}</div>
          <div className="flex flex-wrap items-center gap-2">
            {toolbar}
            {columnToggle && (
              <details className="relative">
                <summary className={`${buttonClass} list-none`}>{t`Columns`}</summary>
                <div className="absolute right-0 z-10 mt-1 flex w-56 flex-col gap-1 rounded-md border border-border bg-surface p-2 shadow-md">
                  {columns
                    .filter((column) => column.hideable !== false)
                    .map((column) => (
                      <label key={column.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={!hidden.has(column.id)}
                          onChange={() => setHidden((set) => toggle(set, column.id))}
                        />
                        {column.label ?? column.header}
                      </label>
                    ))}
                </div>
              </details>
            )}
          </div>
        </div>
      )}
      <div className={`${maxHeight} overflow-auto rounded-md border border-border`}>
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-[1] bg-bg-subtle">
            <tr>
              {selection && (
                <th className="w-8 border-b border-border px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={t`Select all rows`}
                    checked={allSelected}
                    onChange={() => {
                      const next = new Set(selection);
                      for (const key of keys) {
                        if (allSelected) next.delete(key);
                        else next.add(key);
                      }
                      onSelectionChange?.(next);
                    }}
                  />
                </th>
              )}
              {renderSubRow && <th className="w-8 border-b border-border" aria-label={t`Expand`} />}
              {visible.map((column) => (
                <th
                  key={column.id}
                  style={column.size ? { width: column.size, minWidth: column.size } : undefined}
                  className="border-b border-border px-3 py-2 text-left text-xs font-500 text-fg-muted"
                  aria-sort={sort?.id === column.id ? (sort.desc ? 'descending' : 'ascending') : undefined}
                >
                  {column.sortable && onSortChange ? (
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-500 text-fg-muted hover:text-fg"
                      onClick={() => onSortChange(nextSort(column.id))}
                    >
                      {column.header}
                      <span aria-hidden>{sort?.id === column.id ? (sort.desc ? '↓' : '↑') : '↕'}</span>
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={loading && rows?.length ? 'opacity-60' : undefined}>
            {rows?.map((row) => {
              const key = rowKey(row);
              const open = expanded.has(key);
              return (
                <Fragment key={key}>
                  <tr className={selection?.has(key) ? 'bg-accent-soft' : undefined}>
                    {selection && (
                      <td className="border-b border-border px-3 py-2 align-top">
                        <input
                          type="checkbox"
                          aria-label={t`Select row`}
                          checked={selection.has(key)}
                          onChange={() => onSelectionChange?.(toggle(selection, key))}
                        />
                      </td>
                    )}
                    {renderSubRow && (
                      <td className="border-b border-border px-2 py-2 align-top">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={open ? t`Collapse row` : t`Expand row`}
                          disabled={canExpand ? !canExpand(row) : false}
                          className="cursor-pointer border-0 bg-transparent p-0 text-fg-muted hover:text-fg disabled:cursor-default disabled:opacity-30"
                          onClick={() => setExpanded((set) => toggle(set, key))}
                        >
                          {open ? '▾' : '▸'}
                        </button>
                      </td>
                    )}
                    {visible.map((column) => (
                      <td
                        key={column.id}
                        className={`border-b border-border px-3 py-2 align-top ${column.className ?? ''}`}
                      >
                        {column.cell(row)}
                      </td>
                    ))}
                  </tr>
                  {renderSubRow && open && (
                    <tr>
                      <td colSpan={span} className="border-b border-border p-0">
                        {renderSubRow(row)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!rows?.length && (loading || empty) && (
              <tr>
                <td colSpan={span} className="px-3 py-6 text-center text-fg-muted">
                  {loading ? t({ message: 'Loading…', context: 'table' }) : empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {paging && paging.pageCount > 1 && <Pagination {...paging} />}
    </div>
  );
}

/** Previous and next buttons with the page position. */
function Pagination({ page, pageCount, onPageChange }: DataTablePaging) {
  const { t } = useLingui();
  return (
    <nav aria-label={t`Pages`} className="mt-2 flex items-center justify-end gap-2 text-sm">
      <button type="button" className={buttonClass} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
        {t`Previous`}
      </button>
      <span className="text-fg-muted">{t`Page ${page} of ${pageCount}`}</span>
      <button type="button" className={buttonClass} disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
        {t`Next`}
      </button>
    </nav>
  );
}
