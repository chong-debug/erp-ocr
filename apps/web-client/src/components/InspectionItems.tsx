import type { Certificate } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { type ReactNode, useState } from 'react';

import { formatDay, InfoCard } from './Detail';
import { Muted } from './Section';

type Part = 'part1' | 'part2' | 'part3';

/** The dashboard's 檢查項目 card (`CertificateInspectionItemsCard`), read-only: Parts 1–3 in saferp's columns. */
export function InspectionItems({
  certificate,
}: {
  certificate: Pick<Certificate, 'inspectionItems' | 'installationWorks' | 'defects'>;
}) {
  const { t } = useLingui();
  const [part, setPart] = useState<Part>('part1');
  const code = t`Code`;
  const type = t`Installation type`;
  const location = t`Location`;
  const condition = t`Comment on condition`;
  const completed = t`Completion date`;
  const parts: Record<Part, { label: string; heads: string[]; rows: ReactNode[][] }> = {
    part1: {
      label: t`Part I Annual inspection`,
      heads: [code, type, location, condition, completed, t`Next due date`],
      rows: (certificate.inspectionItems ?? []).map((row) => [
        row.code,
        row.typeOfFSI,
        row.location,
        row.commentOnCondition,
        formatDay(row.completionDate),
        formatDay(row.dueDate),
      ]),
    },
    part2: {
      label: t`Part II Installation, modification, repair and inspection works`,
      heads: [code, type, location, t`Nature of work completed`, condition, completed],
      rows: (certificate.installationWorks ?? []).map((row) => [
        row.code,
        row.typeOfFSI,
        row.location,
        row.natureOfWork,
        row.commentOnCondition,
        formatDay(row.completionDate),
      ]),
    },
    part3: {
      label: t`Part III Defects`,
      heads: [code, type, location, t`Outstanding defects`, t`Comment on defects`],
      rows: (certificate.defects ?? []).map((row) => [
        row.code,
        row.typeOfFSI,
        row.location,
        row.outstandingDefects,
        row.commentOnDefects,
      ]),
    },
  };
  const shown = parts[part];
  return (
    <InfoCard title={t`Inspection items`} icon="i-tabler-list-check">
      <div role="tablist" className="mb-3 flex flex-wrap gap-1 rounded-md bg-bg-subtle p-1">
        {(Object.keys(parts) as Part[]).map((id) => (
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
            {parts[id].label}
          </button>
        ))}
      </div>
      {shown.rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {shown.heads.map((head) => (
                  <th
                    key={head}
                    className="border-b border-border px-2 py-1.5 text-left text-xs font-500 text-fg-muted"
                  >
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.rows.map((cells, index) => (
                <tr key={index}>
                  {cells.map((cell, column) => (
                    <td key={column} className="border-b border-border px-2 py-1.5 align-top">
                      {cell ?? '-'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Muted>{t`No data`}</Muted>
      )}
    </InfoCard>
  );
}
