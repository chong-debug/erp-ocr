import type { Fs251JobProgressResult, Fs251RecordResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';
import { StatusPill } from '../../components/StatusPill';
import { useFormatDate } from '../../hooks/use-format-date';
import { userFilePageUrl } from '../../lib/core-server/client';

/** Extracted FS251 records; each opens for review. */
export function useRecordColumns(onReview: (record: Fs251RecordResult) => void): DataTableColumn<Fs251RecordResult>[] {
  const { t } = useLingui();
  return [
    {
      id: 'serial',
      header: t`Serial number`,
      cell: (record) => record.serial ?? '—',
      className: 'whitespace-nowrap',
    },
    { id: 'client', header: t`Client name`, cell: (record) => record.client || '—' },
    {
      id: 'premises',
      header: t`Premises / address`,
      cell: (record) => (
        <>
          {record.premises || '—'}
          {record.warnings.map((warning) => (
            <span key={warning} className="mt-1 block text-xs text-warning">
              ⚑ {warning}
            </span>
          ))}
        </>
      ),
    },
    {
      id: 'source',
      header: t`Source`,
      cell: (record) => (
        <>
          <a
            href={userFilePageUrl(record.file.toHexString(), record.page)}
            target="_blank"
            rel="noopener"
            className="text-accent"
          >
            {record.fileName}
          </a>
          <span className="block text-xs text-fg-muted">{t`Page ${record.page}`}</span>
        </>
      ),
    },
    {
      id: 'match',
      header: t`Match`,
      cell: (record) => (
        <>
          <StatusPill status={record.status} />
          {record.decisionStale && (
            <span className="mt-1 block text-xs text-warning">{t`Reviewed before the list was confirmed again`}</span>
          )}
        </>
      ),
    },
    {
      id: 'actions',
      header: t`Actions`,
      cell: (record) => (
        <button type="button" className={buttonClass} disabled={record.superseded} onClick={() => onReview(record)}>
          {t`Review`}
        </button>
      ),
    },
  ];
}

/** Finished FS251 jobs, after the dashboard's `createJobColumns`; a job's records open from its row. */
export function useFs251JobColumns(
  onViewRecords: (job: Fs251JobProgressResult) => void,
): DataTableColumn<Fs251JobProgressResult>[] {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  return [
    {
      id: 'jobId',
      header: t`Job ID`,
      cell: (job) => (
        <span className="block max-w-32 truncate tabular-nums text-fg-muted" title={job.jobId}>
          {job.jobId}
        </span>
      ),
    },
    { id: 'status', header: t`Status`, cell: (job) => <StatusPill status={job.status} /> },
    {
      id: 'document',
      header: t`Files`,
      cell: (job) => (
        <span className="block max-w-64 truncate" title={job.documentName}>
          {job.documentName}
        </span>
      ),
    },
    {
      id: 'mode',
      header: t`Extraction`,
      cell: (job) => (job.mode === 'vision' ? t`Vision: ${job.visionModel ?? '—'}` : t`Local OCR`),
    },
    {
      id: 'pages',
      header: t({ message: 'Pages', context: 'page count' }),
      cell: (job) => job.totalPages,
      className: 'tabular-nums',
    },
    { id: 'records', header: t`Records`, cell: (job) => job.recordCount, className: 'tabular-nums' },
    {
      id: 'created',
      header: t`Created`,
      cell: (job) => formatDate(job.createdAt.toISOString()),
      className: 'whitespace-nowrap text-fg-muted',
    },
    {
      id: 'actions',
      header: t`Actions`,
      cell: (job) => (
        <button type="button" className={buttonClass} disabled={!job.recordCount} onClick={() => onViewRecords(job)}>
          {t`View records`}
        </button>
      ),
    },
  ];
}
