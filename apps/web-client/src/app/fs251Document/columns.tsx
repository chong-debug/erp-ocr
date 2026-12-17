import { useLingui } from '@lingui/react/macro';

import type { DataTableColumn } from '../../components/DataTable';
import { userFilePageUrl } from '../../lib/core-server/client';
import type { Fs251CertificateRow } from './rows';

/**
 * The dashboard's FS251 certificate columns (`createFs251Columns`). As in the dashboard, the contractual code and name
 * are the site's, the location code is the site's name and the location name its address.
 */
export function useFs251CertificateColumns(): DataTableColumn<Fs251CertificateRow>[] {
  const { t } = useLingui();
  const text = (value: string | null | undefined) => value || '—';
  return [
    {
      id: 'certificates',
      header: t`Certificates`,
      cell: ({ record }) => (
        <>
          <a
            href={userFilePageUrl(record.file.toHexString(), record.page)}
            target="_blank"
            rel="noopener"
            className="whitespace-nowrap text-accent tabular-nums"
          >
            {record.serial ?? t`Serial unreadable`}
          </a>
          <span className="block text-xs text-fg-muted">{t`Page ${record.page}`}</span>
        </>
      ),
    },
    {
      id: 'filename',
      header: t`File name`,
      cell: ({ record }) => (
        <span className="block max-w-64 truncate" title={record.fileName}>
          {record.fileName}
        </span>
      ),
    },
    {
      id: 'contractualCode',
      header: t`Contractual code`,
      cell: ({ record, location }) => text(record.locationContractualCode ?? location?.contractualCode),
      className: 'whitespace-nowrap',
    },
    {
      id: 'contractualName',
      header: t`Contractual name`,
      cell: ({ record, location }) => text(record.locationContractualName ?? location?.contractualName),
    },
    { id: 'locationCode', header: t`Location code`, cell: ({ record }) => text(record.locationCode) },
    { id: 'locationName', header: t`Location name`, cell: ({ record }) => text(record.locationName) },
    {
      id: 'predecessor',
      header: t`Legacy`,
      cell: ({ predecessor }) => (predecessor ? t`Yes` : t`No`),
    },
  ];
}
