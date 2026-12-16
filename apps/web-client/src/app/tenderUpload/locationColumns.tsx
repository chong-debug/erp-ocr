import type { DraftContractualLocation } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { useAddressLabels } from '../../components/AddressFields';
import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';
import { userFileUrl } from '../../lib/core-server/client';

const text = (value: string | null | undefined) => (
  <span className="inline-block min-w-24 max-w-56 whitespace-normal break-words text-xs leading-snug">
    {value?.trim() || '—'}
  </span>
);

const joinLines = (...lines: (string | null | undefined)[]) => lines.filter(Boolean).join('；') || null;

const formatLngLat = (draft: DraftContractualLocation) => {
  const coordinates = draft.geometry?.coordinates;
  return coordinates && coordinates.length >= 2 ? `${coordinates[0]}, ${coordinates[1]}` : '—';
};

/** A row a model read directly, rather than the table parser. */
export const isAiRow = (draft: DraftContractualLocation) => (draft.rawData.method ?? '').startsWith('llm-');

/**
 * Draft location columns, after the dashboard's tender `createLocationColumns`. Recipients and teams show the cells
 * as printed (`rawData`); the draft's own fields are saferp contact and team IDs.
 */
export function useDraftLocationColumns(onEdit: (draft: DraftContractualLocation) => void) {
  const { t } = useLingui();
  const labels = useAddressLabels();
  const columns: DataTableColumn<DraftContractualLocation>[] = [
    {
      id: 'contractualCode',
      header: t`Contract Code`,
      cell: (d) => d.contractualCode || '—',
      className: 'whitespace-nowrap text-xs tabular-nums',
    },
    {
      id: 'contractualName',
      header: t`Contract Name`,
      cell: (d) => (
        <span className="inline-block min-w-32 whitespace-normal break-words text-xs font-500 leading-snug">
          {isAiRow(d) && (
            <span className="mr-1 text-warning" title={t`Read by a model`}>
              ✦
            </span>
          )}
          {d.contractualName}
          {d.rawData.evidenceQuote && (
            <span className="block font-400 text-fg-muted" title={t`Text the model quoted from the page`}>
              “{d.rawData.evidenceQuote}”
            </span>
          )}
          {d.warnings?.map((warning) => (
            <span key={warning} className="block font-400 text-warning">
              ⚑ {warning}
            </span>
          ))}
        </span>
      ),
    },
    { id: 'address1', header: labels.address1, cell: (d) => text(d.address.address1) },
    { id: 'chiAddress1', header: labels.chiAddress1, cell: (d) => text(d.address.chiAddress1) },
    {
      id: 'address23',
      header: t`English address 2/3`,
      cell: (d) => text(joinLines(d.address.address2, d.address.address3)),
    },
    {
      id: 'chiAddress23',
      header: t`Chinese address 2/3`,
      cell: (d) => text(joinLines(d.address.chiAddress2, d.address.chiAddress3)),
    },
    { id: 'district', header: t`District`, cell: (d) => text(d.district) },
    { id: 'region', header: t({ message: 'Region', context: 'saferp location field' }), cell: (d) => text(d.region) },
    { id: 'department', header: t`Division`, cell: (d) => text(d.department) },
    { id: 'category', header: t`Category`, cell: (d) => text(d.category) },
    { id: 'mailTo', header: t`Recipients`, cell: (d) => text(d.rawData.mailTo) },
    { id: 'mailCc', header: t`CC`, cell: (d) => text(d.rawData.mailCc) },
    {
      id: 'defaultInspectionTeam',
      header: t`Default Inspection Team`,
      cell: (d) => text(d.rawData.defaultInspectionTeam),
    },
    {
      id: 'defaultEmergencyCallTeam',
      header: t`Default Emergency Call Team`,
      cell: (d) => text(d.rawData.defaultEmergencyCallTeam),
    },
    {
      id: 'sourcePage',
      header: t`Source page`,
      cell: (d) =>
        d.sourceFile ? (
          <a
            href={`${userFileUrl(d.sourceFile.toHexString())}#page=${d.sourcePage.split(',')[0]}`}
            target="_blank"
            rel="noopener"
            className="text-xs text-accent"
          >
            {d.sourcePage}
          </a>
        ) : (
          text(d.sourcePage)
        ),
    },
    { id: 'geoAddress', header: t`Geo address`, cell: (d) => text(d.geoAddress) },
    {
      id: 'geoScore',
      header: t`Geo score`,
      cell: (d) => d.geoScore ?? '—',
      className: 'text-xs tabular-nums',
    },
    {
      id: 'lngLat',
      header: t`Longitude, latitude`,
      cell: formatLngLat,
      className: 'whitespace-nowrap font-mono text-[11px] tabular-nums',
    },
    {
      id: 'actions',
      header: t`Actions`,
      cell: (d) => (
        <button type="button" className={buttonClass} onClick={() => onEdit(d)}>
          {t`Edit`}
        </button>
      ),
    },
  ];
  return columns;
}
