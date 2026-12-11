import { useLingui } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';
import { StatusPill } from '../../components/StatusPill';
import { useFormatDate } from '../../hooks/use-format-date';
import { type OcrJob, type OcrObservation, sourceUrl } from '../../lib/ocr-poc/client';

/** Extracted FS251 records; `fileNames` maps a PoC source to the name it was uploaded under. */
export function useObservationColumns(fileNames: ReadonlyMap<string, string>): DataTableColumn<OcrObservation>[] {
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
          <a href={sourceUrl(record.source, record.page)} target="_blank" rel="noopener" className="text-accent">
            {fileNames.get(record.source) ?? record.source}
          </a>
          <span className="block text-xs text-fg-muted">{t`Page ${record.page}`}</span>
        </>
      ),
    },
    { id: 'match', header: t`Match`, cell: (record) => <StatusPill status={record.match?.status ?? 'unmatched'} /> },
  ];
}

/** A finished FS251 job with what it read: its source files and the records extracted from them. */
export interface Fs251FinishedJob {
  job: OcrJob;
  sources: readonly string[];
  records: readonly OcrObservation[];
}

/** Finished FS251 jobs, after the dashboard's `createJobColumns`; a job's records open from its row. */
export function useFs251JobColumns(
  onViewRecords: (job: Fs251FinishedJob) => void,
): DataTableColumn<Fs251FinishedJob>[] {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  return [
    {
      id: 'jobId',
      header: t`Job ID`,
      cell: ({ job }) => (
        <span className="block max-w-32 truncate tabular-nums text-fg-muted" title={job.id}>
          {job.id}
        </span>
      ),
    },
    { id: 'status', header: t`Status`, cell: ({ job }) => <StatusPill status={job.status} /> },
    {
      id: 'currentPhase',
      header: t`Current phase`,
      cell: ({ job }) => (
        <span className={job.error ? 'text-danger' : undefined}>{job.error || job.progress || '—'}</span>
      ),
    },
    { id: 'files', header: t`Files`, cell: ({ sources }) => sources.length, className: 'tabular-nums' },
    { id: 'records', header: t`Records`, cell: ({ records }) => records.length, className: 'tabular-nums' },
    {
      id: 'created',
      header: t`Created`,
      cell: ({ job }) => formatDate(job.created_at),
      className: 'whitespace-nowrap text-fg-muted',
    },
    {
      id: 'actions',
      header: t`Actions`,
      cell: (row) => (
        <button type="button" className={buttonClass} disabled={!row.records.length} onClick={() => onViewRecords(row)}>
          {t`View records`}
        </button>
      ),
    },
  ];
}
