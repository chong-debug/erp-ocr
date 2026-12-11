import type { ContractualLocation, ContractualLocationWithLocations } from '@erp-ocr/schema';
import { Trans, useLingui } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';

/**
 * Contractual location group columns in the dashboard's `createLocationGroupColumns` order. erp-ocr has no teams yet,
 * so the two team columns stay empty.
 */
export function useLocationGroupColumns(
  onAddLocation?: (location: ContractualLocation) => void,
): DataTableColumn<ContractualLocationWithLocations>[] {
  const { t } = useLingui();
  const emails = (list: readonly string[]) =>
    list.length ? <span className="break-all">{list.join(', ')}</span> : '—';
  const notAvailable = () => <span className="text-fg-muted">—</span>;
  return [
    {
      id: 'contractualCode',
      header: t`Contractual code`,
      cell: (group) => group.contractualLocation.contractualCode,
      className: 'whitespace-nowrap font-500',
      sortable: true,
    },
    {
      id: 'contractualName',
      header: t`Contractual name`,
      cell: (group) => group.contractualLocation.contractualName,
      sortable: true,
    },
    {
      id: 'department',
      header: t`Department`,
      cell: (group) => group.contractualLocation.department || '—',
    },
    {
      id: 'region',
      header: t`Region`,
      cell: (group) => group.contractualLocation.region || '—',
    },
    { id: 'mailTo', header: t`Mail to`, cell: (group) => emails(group.contractualLocation.mailTo) },
    { id: 'mailCc', header: t`Mail cc`, cell: (group) => emails(group.contractualLocation.mailCc) },
    { id: 'defaultInspectionTeam', header: t`Default inspection team`, cell: notAvailable },
    { id: 'defaultEmergencyCallTeam', header: t`Default emergency call team`, cell: notAvailable },
    {
      id: 'locationCount',
      header: t`Locations`,
      cell: (group) => group.locationCount,
      className: 'tabular-nums',
      sortable: true,
    },
    ...(onAddLocation
      ? [
          {
            id: 'actions',
            header: t`Actions`,
            cell: (group: ContractualLocationWithLocations) => (
              <button type="button" className={buttonClass} onClick={() => onAddLocation(group.contractualLocation)}>
                <Trans>Add location</Trans>
              </button>
            ),
          },
        ]
      : []),
  ];
}
