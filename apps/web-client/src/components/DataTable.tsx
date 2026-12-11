import type { ReactNode } from 'react';

/** One table column: a stable id, its header and how to render a row's cell. */
export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
}

/** Column-driven table, the counterpart of the dashboard's `DataTable` without sorting or paging. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
}: {
  columns: DataTableColumn<T>[];
  rows: readonly T[] | undefined;
  rowKey: (row: T) => string;
  empty?: ReactNode;
}) {
  return (
    <div className="max-h-96 overflow-auto rounded-md border border-border">
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-bg-subtle">
          <tr>
            {columns.map((column) => (
              <th key={column.id} className="border-b border-border px-3 py-2 text-left text-xs font-500 text-fg-muted">
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows?.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td key={column.id} className={`border-b border-border px-3 py-2 align-top ${column.className ?? ''}`}>
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
          {!rows?.length && empty && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-6 text-center text-fg-muted">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
