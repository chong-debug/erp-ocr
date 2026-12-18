import type { ContractualLocation, ContractualLocationWithLocations } from '@erp-ocr/schema';
import { Trans, useLingui } from '@lingui/react/macro';
import type { ObjectId } from 'bson';
import type { MouseEvent } from 'react';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';

/** The dashboard's `TruncateTextCell`: the value, or `-` when blank, with the full value as its tooltip. */
function TextCell({
  value,
  className,
  tooltip = true,
}: {
  value?: string | null;
  className?: string;
  tooltip?: boolean;
}) {
  return (
    <div className={`w-full min-w-0 ${className ?? ''}`} title={tooltip && value ? value : undefined}>
      {value?.trim() ? value : '-'}
    </div>
  );
}

/** The dashboard's `LinkCell`: a link-styled button, disabled when there is nowhere to go. */
function LinkCell({ value, onClick }: { value?: string | null; onClick?: (e: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      className="w-full max-w-full min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left font-500 text-accent hover:underline disabled:cursor-default disabled:text-fg disabled:no-underline"
      onClick={onClick}
      onContextMenu={onClick}
      disabled={!onClick}
    >
      <div className="w-full min-w-0 truncate font-500" title={value ?? undefined}>
        {value?.trim() ? value : '-'}
      </div>
    </button>
  );
}

/**
 * The dashboard's `createLocationGroupColumns`: the same columns, order, widths and cells. The table adds the select
 * and expand columns in front, as the dashboard's table does. erp-ocr has no teams yet, so the two team columns show
 * `-`; mail recipients are stored as email addresses rather than contact records. Excel export is not ported.
 */
export function useLocationGroupColumns(
  onAddLocation?: (location: ContractualLocation) => void,
  onNavigateToContractualLocation?: (
    contractualLocation: ContractualLocation,
    e: MouseEvent<HTMLButtonElement>,
  ) => void,
): DataTableColumn<ContractualLocationWithLocations>[] {
  const { t } = useLingui();
  // saferp shows contact and team names; erp-ocr holds their IDs but has no contact or team records yet.
  const getContactEmails = (contacts: readonly ObjectId[] | undefined) =>
    contacts?.length ? t`${contacts.length} contact(s)` : '-';
  const getTeamName = (team: ObjectId | null | undefined) => (team ? team.toHexString() : '-');

  return [
    {
      id: 'contractualCode',
      header: t`Contract Code`,
      cell: (group) => {
        const cl = group.contractualLocation;
        return (
          <LinkCell
            value={cl.contractualCode}
            onClick={onNavigateToContractualLocation && ((e) => onNavigateToContractualLocation(cl, e))}
          />
        );
      },
      size: 140,
      sortable: true,
    },
    {
      id: 'contractualName',
      header: t`Contract Name`,
      cell: (group) => <TextCell value={group.contractualLocation.contractualName} className="font-500" />,
      size: 1400,
      sortable: true,
    },
    {
      id: 'department',
      header: t`Division`,
      cell: (group) => <TextCell value={group.contractualLocation.department} />,
      size: 150,
    },
    {
      id: 'region',
      header: t({ message: 'Region', context: 'saferp location field' }),
      cell: (group) => <TextCell value={group.contractualLocation.region} />,
      size: 150,
    },
    {
      id: 'mailTo',
      header: t`Recipients`,
      cell: (group) => <TextCell value={getContactEmails(group.contractualLocation.mailTo)} />,
      size: 250,
    },
    {
      id: 'mailCc',
      header: t`CC`,
      cell: (group) => <TextCell value={getContactEmails(group.contractualLocation.mailCc)} />,
      size: 250,
    },
    {
      id: 'defaultInspectionTeam',
      header: t`Default Inspection Team`,
      cell: (group) => <TextCell value={getTeamName(group.contractualLocation.defaultInspectionTeam)} />,
      size: 120,
    },
    {
      id: 'defaultEmergencyCallTeam',
      header: t`Default Emergency Call Team`,
      cell: (group) => <TextCell value={getTeamName(group.contractualLocation.defaultEmergencyCallTeam)} />,
      size: 120,
    },
    {
      id: 'locationCount',
      header: t`Location Count`,
      cell: (group) => <TextCell value={String(group.locationCount || 0)} tooltip={false} />,
      size: 200,
      sortable: true,
    },
    ...(onAddLocation
      ? [
          {
            id: 'actions',
            header: t`Actions`,
            cell: (group: ContractualLocationWithLocations) => (
              <button type="button" className={buttonClass} onClick={() => onAddLocation(group.contractualLocation)}>
                + <Trans>Add Location</Trans>
              </button>
            ),
            hideable: false,
            size: 120,
          },
        ]
      : []),
  ];
}
