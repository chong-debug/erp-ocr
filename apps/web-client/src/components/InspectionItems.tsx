import type { Certificate, DefectItem, InspectionItem, InstallationWorkItem } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { buttonClass } from './buttonStyles';
import { formatDay, InfoCard } from './Detail';
import { inputClass } from './Field';
import { Muted } from './Section';

/** saferp's Parts 1–3 rows of a certificate. */
export interface CertificateRows {
  inspectionItems: InspectionItem[];
  installationWorks: InstallationWorkItem[];
  defects: DefectItem[];
}

type Part = keyof CertificateRows;
type Kind = 'code' | 'text' | 'date';
type Cell = number | string | Date | null;
interface Column<Row> {
  key: keyof Row & string;
  label: string;
  kind: Kind;
}

const rowsOf = (certificate: Pick<Certificate, Part>): CertificateRows => ({
  inspectionItems: certificate.inspectionItems ?? [],
  installationWorks: certificate.installationWorks ?? [],
  defects: certificate.defects ?? [],
});

/** A date input's day as stored: midnight UTC, as the scan's dates are read. */
const dayOf = (value: Cell) => (value instanceof Date ? value.toISOString().slice(0, 10) : '');

/** An input's text as the column's value: a whole code, trimmed text or a day; empty is null. */
function parse(kind: Kind, text: string): Cell {
  if (!text.trim()) return null;
  if (kind === 'date') return new Date(`${text}T00:00:00.000Z`);
  if (kind === 'code') return Number.isFinite(Number(text)) ? Number(text) : null;
  return text;
}

const shown = (value: Cell) => (value instanceof Date ? formatDay(value) : value) ?? '-';

/** One Part's rows: as text, or as inputs while editing, with a remove button per row and one to add a row. */
function PartTable<Row extends Record<keyof Row, Cell>>({
  rows,
  columns,
  blank,
  editing,
  onChange,
}: {
  rows: Row[];
  columns: Column<Row>[];
  blank: Row;
  editing: boolean;
  onChange: (rows: Row[]) => void;
}) {
  const { t } = useLingui();
  const set = (index: number, column: Column<Row>, text: string) =>
    onChange(rows.map((row, at) => (at === index ? { ...row, [column.key]: parse(column.kind, text) } : row)));
  if (!rows.length && !editing) return <Muted>{t`No data`}</Muted>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                className="border-b border-border px-2 py-1.5 text-left text-xs font-500 text-fg-muted"
              >
                {column.label}
              </th>
            ))}
            {editing && <th className="border-b border-border" aria-label={t`Actions`} />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td key={column.key} className="border-b border-border px-2 py-1.5 align-top">
                  {editing ? (
                    <input
                      aria-label={`${column.label} ${index + 1}`}
                      type={column.kind === 'date' ? 'date' : column.kind === 'code' ? 'number' : 'text'}
                      className={`${inputClass} min-w-24 px-2 py-1 text-sm`}
                      value={column.kind === 'date' ? dayOf(row[column.key]) : (row[column.key] ?? '').toString()}
                      onChange={(event) => set(index, column, event.target.value)}
                    />
                  ) : (
                    shown(row[column.key])
                  )}
                </td>
              ))}
              {editing && (
                <td className="border-b border-border px-2 py-1.5 align-top">
                  <button
                    type="button"
                    className={`${buttonClass} px-2`}
                    aria-label={t`Remove row ${index + 1}`}
                    onClick={() => onChange(rows.filter((_, at) => at !== index))}
                  >
                    <span className="i-tabler-trash block" aria-hidden />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <button
          type="button"
          className={`${buttonClass} mt-2 inline-flex items-center gap-1`}
          onClick={() => onChange([...rows, blank])}
        >
          <span className="i-tabler-plus block" aria-hidden />
          {t`Add row`}
        </button>
      )}
    </div>
  );
}

/**
 * The dashboard's 檢查項目 card (`CertificateInspectionItemsCard`): Parts 1–3 in saferp's columns. With `onSave`, an
 * Edit button lets a person correct, add and remove rows; Save sends all three Parts.
 */
export function InspectionItems({
  certificate,
  onSave,
  busy,
}: {
  certificate: Pick<Certificate, Part>;
  onSave?: (rows: CertificateRows) => Promise<unknown>;
  busy?: boolean;
}) {
  const { t } = useLingui();
  const [part, setPart] = useState<Part>('inspectionItems');
  const [draft, setDraft] = useState<CertificateRows>();
  const rows = draft ?? rowsOf(certificate);
  const editing = draft !== undefined;
  const code = t`Code`;
  const type = t`Installation type`;
  const location = t`Location`;
  const condition = t`Comment on condition`;
  const completed = t`Completion date`;
  const labels: Record<Part, string> = {
    inspectionItems: t`Part I Annual inspection`,
    installationWorks: t`Part II Installation, modification, repair and inspection works`,
    defects: t`Part III Defects`,
  };
  const change =
    <Key extends Part>(key: Key) =>
    (next: CertificateRows[Key]) =>
      setDraft({ ...rows, [key]: next });
  const save = () =>
    onSave?.(rows).then(
      () => setDraft(undefined),
      () => undefined,
    );

  return (
    <InfoCard title={t`Inspection items`} icon="i-tabler-list-check">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" className="flex min-w-0 flex-1 flex-wrap gap-1 rounded-md bg-bg-subtle p-1">
          {(Object.keys(labels) as Part[]).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={part === id}
              onClick={() => setPart(id)}
              className={`min-w-0 flex-1 cursor-pointer rounded border-0 px-2 py-1 text-sm ${
                part === id ? 'bg-surface font-500 text-fg shadow-sm' : 'bg-transparent text-fg-muted hover:text-fg'
              }`}
            >
              {labels[id]}
            </button>
          ))}
        </div>
        {onSave &&
          (editing ? (
            <>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => setDraft(undefined)}>
                {t`Cancel`}
              </button>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void save()}>
                {busy ? t`Saving…` : t`Save`}
              </button>
            </>
          ) : (
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setDraft(rows)}>
              {t`Edit`}
            </button>
          ))}
      </div>
      {part === 'inspectionItems' && (
        <PartTable
          rows={rows.inspectionItems}
          editing={editing}
          onChange={change('inspectionItems')}
          blank={{
            code: null,
            typeOfFSI: null,
            location: null,
            commentOnCondition: null,
            completionDate: null,
            dueDate: null,
          }}
          columns={[
            { key: 'code', label: code, kind: 'code' },
            { key: 'typeOfFSI', label: type, kind: 'text' },
            { key: 'location', label: location, kind: 'text' },
            { key: 'commentOnCondition', label: condition, kind: 'text' },
            { key: 'completionDate', label: completed, kind: 'date' },
            { key: 'dueDate', label: t`Next due date`, kind: 'date' },
          ]}
        />
      )}
      {part === 'installationWorks' && (
        <PartTable
          rows={rows.installationWorks}
          editing={editing}
          onChange={change('installationWorks')}
          blank={{
            code: null,
            typeOfFSI: null,
            location: null,
            natureOfWork: null,
            commentOnCondition: null,
            completionDate: null,
          }}
          columns={[
            { key: 'code', label: code, kind: 'code' },
            { key: 'typeOfFSI', label: type, kind: 'text' },
            { key: 'location', label: location, kind: 'text' },
            { key: 'natureOfWork', label: t`Nature of work completed`, kind: 'text' },
            { key: 'commentOnCondition', label: condition, kind: 'text' },
            { key: 'completionDate', label: completed, kind: 'date' },
          ]}
        />
      )}
      {part === 'defects' && (
        <PartTable
          rows={rows.defects}
          editing={editing}
          onChange={change('defects')}
          blank={{ code: null, typeOfFSI: null, location: null, outstandingDefects: null, commentOnDefects: null }}
          columns={[
            { key: 'code', label: code, kind: 'code' },
            { key: 'typeOfFSI', label: type, kind: 'text' },
            { key: 'location', label: location, kind: 'text' },
            { key: 'outstandingDefects', label: t`Outstanding defects`, kind: 'text' },
            { key: 'commentOnDefects', label: t`Comment on defects`, kind: 'text' },
          ]}
        />
      )}
    </InfoCard>
  );
}
