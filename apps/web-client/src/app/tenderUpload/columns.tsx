import type { TenderJobProgressResult } from '@erp-ocr/schema';
import { Trans } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';
import { StatusPill } from '../../components/StatusPill';

/** Tender job table columns, after the dashboard's `createJobColumns`. */
export function createJobColumns({
  formatDate,
  pendingJobId,
  onView,
  onResume,
  onDelete,
}: {
  formatDate: (value: string) => string;
  pendingJobId?: string;
  onView?: (job: TenderJobProgressResult) => void;
  onResume: (job: TenderJobProgressResult) => void;
  onDelete: (job: TenderJobProgressResult) => void;
}): DataTableColumn<TenderJobProgressResult>[] {
  return [
    {
      id: 'documentName',
      header: <Trans context="tender">Document</Trans>,
      cell: (job) => job.documentName,
    },
    {
      id: 'status',
      header: <Trans context="tender">Status</Trans>,
      cell: (job) => <StatusPill status={job.status} />,
    },
    {
      id: 'currentPhase',
      header: <Trans context="tender">Current phase</Trans>,
      cell: (job) => (
        <span className={job.errorMessage ? 'text-danger' : ''}>{job.errorMessage || job.currentPhase}</span>
      ),
    },
    {
      id: 'progress',
      header: <Trans context="tender">Pages</Trans>,
      cell: (job) => (job.totalPages ? `${job.pagesProcessed} / ${job.totalPages}` : '—'),
      className: 'whitespace-nowrap',
    },
    {
      id: 'createdAt',
      header: <Trans context="tender">Created</Trans>,
      cell: (job) => formatDate(job.createdAt.toISOString()),
      className: 'whitespace-nowrap text-fg-muted',
    },
    {
      id: 'actions',
      header: <Trans context="tender">Actions</Trans>,
      cell: (job) => {
        const busy = pendingJobId === job.jobId;
        return (
          <div className="flex gap-2">
            {onView && job.status === 'done' && (
              <button type="button" className={buttonClass} onClick={() => onView(job)}>
                <Trans context="tender">View</Trans>
              </button>
            )}
            {job.status === 'failed' && (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onResume(job)}>
                <Trans context="tender">Resume</Trans>
              </button>
            )}
            {job.status !== 'processing' && (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onDelete(job)}>
                <Trans context="tender">Delete</Trans>
              </button>
            )}
          </div>
        );
      },
    },
  ];
}
