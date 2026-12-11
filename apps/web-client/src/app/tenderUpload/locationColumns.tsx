import type { ContractualLocation, DraftContractualLocation } from '@erp-ocr/schema';
import { Trans } from '@lingui/react/macro';

import type { DataTableColumn } from '../../components/DataTable';
import { userFileUrl } from '../../lib/core-server/client';

const Warnings = ({ warnings }: { warnings: string[] }) =>
  warnings.map((warning) => (
    <span key={warning} className="block text-xs text-warning">
      ⚑ {warning}
    </span>
  ));

export function createDraftLocationColumns(): DataTableColumn<DraftContractualLocation>[] {
  return [
    {
      id: 'contractualCode',
      header: <Trans context="tender">Item</Trans>,
      cell: (draft) => draft.contractualCode,
      className: 'whitespace-nowrap',
    },
    {
      id: 'contractualName',
      header: <Trans context="tender">Venue name</Trans>,
      cell: (draft) => (
        <>
          {draft.contractualName}
          <Warnings warnings={draft.warnings} />
        </>
      ),
    },
    {
      id: 'region',
      header: <Trans context="tender">Region</Trans>,
      cell: (draft) => draft.region || '—',
    },
    {
      id: 'structureNumber',
      header: <Trans context="tender">Structure ID</Trans>,
      cell: (draft) => draft.rawData.structureNumber || '—',
    },
    {
      id: 'sourcePage',
      header: <Trans context="tender">Page</Trans>,
      cell: (draft) => (
        <a
          href={`${userFileUrl(draft.sourceFile.toHexString())}#page=${draft.sourcePage.split(',')[0]}`}
          target="_blank"
          rel="noopener"
          className="text-accent"
        >
          {draft.sourcePage}
        </a>
      ),
    },
  ];
}

export function createContractualLocationColumns(): DataTableColumn<ContractualLocation>[] {
  return [
    {
      id: 'contractualCode',
      header: <Trans context="tender">Item</Trans>,
      cell: (location) => location.contractualCode,
      className: 'whitespace-nowrap',
    },
    {
      id: 'contractualName',
      header: <Trans context="tender">Venue name</Trans>,
      cell: (location) => location.contractualName,
    },
    {
      id: 'region',
      header: <Trans context="tender">Region</Trans>,
      cell: (location) => location.region || '—',
    },
  ];
}
