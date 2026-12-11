import type { TenderJobProgressResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';
import { StatusPill } from '../../components/StatusPill';
import { useFormatDate } from '../../hooks/use-format-date';

/** Finished tender job columns, after the dashboard's `createJobColumns`, plus the extraction result. */
export function useJobColumns({
  pendingJobId,
  onEdit,
  onDelete,
}: {
  pendingJobId?: string;
  onEdit: (job: TenderJobProgressResult) => void;
  onDelete: (job: TenderJobProgressResult) => void;
}): DataTableColumn<TenderJobProgressResult>[] {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  return [
    { id: 'documentName', header: t`Document name`, cell: (job) => job.documentName, className: 'font-500' },
    { id: 'status', header: t`Status`, cell: (job) => <StatusPill status={job.status} /> },
    { id: 'currentPhase', header: t`Current phase`, cell: (job) => job.currentPhase },
    {
      id: 'progress',
      header: t`Page progress`,
      cell: (job) => `${job.pagesProcessed} / ${job.totalPages}`,
      className: 'whitespace-nowrap tabular-nums',
    },
    {
      id: 'result',
      header: t`Extraction result`,
      cell: (job) =>
        job.result && (
          <div className="flex flex-wrap items-center gap-1">
            <StatusPill status={job.result.status} />
            {job.adoptedAt && <StatusPill status="in_use" />}
          </div>
        ),
    },
    {
      id: 'createdAt',
      header: t`Created`,
      cell: (job) => formatDate(job.createdAt.toISOString()),
      className: 'whitespace-nowrap text-fg-muted',
    },
    {
      id: 'actions',
      header: t`Actions`,
      cell: (job) => (
        <div className="flex gap-2">
          <button type="button" className={buttonClass} onClick={() => onEdit(job)}>
            {t`Edit`}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={pendingJobId === job.jobId}
            onClick={() => onDelete(job)}
          >
            {t`Delete`}
          </button>
        </div>
      ),
    },
  ];
}
