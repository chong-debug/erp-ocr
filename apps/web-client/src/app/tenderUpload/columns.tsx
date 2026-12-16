import type { TenderRerunBody } from '@erp-ocr/contract/core';
import type { TenderJobAction, TenderJobProgressResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import type { DataTableColumn } from '../../components/DataTable';
import { StatusPill } from '../../components/StatusPill';
import { isPaidJob, pendingFallback } from '../../hooks/fetch/use-tender-jobs';
import { useFormatDate } from '../../hooks/use-format-date';

/** A re-run offered on a finished job; `paid` says whether it always makes model requests. */
interface Rerun {
  body: TenderRerunBody;
  label: string;
  paid: boolean;
  show: (job: TenderJobProgressResult) => boolean;
}

/** Whether the PoC offers to learn a structure: no schedule page, or a section no template fits. */
const needsLearning = (job: TenderJobProgressResult) =>
  !!job.result &&
  job.action !== 'ai' &&
  job.result.status !== 'review_required' &&
  (!job.result.selectedPages.length ||
    job.result.sections.some(
      (s) => s.kind === 'uncertain' && !s.templateId && !s.warnings.some((w) => w.includes('too close')),
    ));

/** Whether the PoC offers direct extraction: a schedule section a model classified as not a table. */
const needsDirect = (job: TenderJobProgressResult) =>
  !!job.result && job.result.nonTablePages.length > 0 && job.result.status !== 'review_required';

/** How a job read its PDFs, with the models a paid job ran with. */
export function useActionLabel() {
  const { t } = useLingui();
  const labels: Record<TenderJobAction, string> = {
    parse: t`Table parser`,
    learn: t`Learn new structure (paid)`,
    direct: t`Direct extraction (paid)`,
    ai: t`Full AI extraction (paid)`,
  };
  return (job: TenderJobProgressResult) => {
    const label =
      job.action === 'parse' && job.config?.autoExtract ? t`Table parser with auto extract (paid)` : labels[job.action];
    const models = [job.models.discovery, job.models.extraction].filter((model, index, all) => {
      return model !== null && all.indexOf(model) === index;
    });
    return models.length ? `${label}: ${models.join(', ')}` : label;
  };
}

/**
 * Finished tender job columns, after the dashboard's `createJobColumns`, plus the extraction result and the PoC's
 * paid steps. Failed paid jobs are listed here too, so their outcome is reviewed and they can be resumed.
 */
export function useJobColumns({
  pendingJobId,
  onEdit,
  onDelete,
  onRerun,
  onResume,
  onApproveFallback,
}: {
  pendingJobId?: string;
  onEdit: (job: TenderJobProgressResult) => void;
  onDelete: (job: TenderJobProgressResult) => void;
  onRerun: (job: TenderJobProgressResult, rerun: Rerun) => void;
  onResume: (job: TenderJobProgressResult) => void;
  onApproveFallback: (job: TenderJobProgressResult) => void;
}): DataTableColumn<TenderJobProgressResult>[] {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  const actionLabel = useActionLabel();
  const reruns: Rerun[] = [
    { body: { action: 'learn' }, label: t`Learn new structure (paid)`, paid: true, show: needsLearning },
    {
      body: { action: 'direct' },
      label: t`Allow direct extraction for non-table pages (paid)`,
      paid: true,
      show: needsDirect,
    },
    { body: { action: 'parse' }, label: t`Parse again`, paid: false, show: () => true },
    { body: { action: 'ai' }, label: t`Full AI extraction (paid)`, paid: true, show: () => true },
  ];
  return [
    { id: 'documentName', header: t`Document name`, cell: (job) => job.documentName, className: 'font-500' },
    { id: 'status', header: t`Status`, cell: (job) => <StatusPill status={job.status} /> },
    {
      id: 'method',
      header: t`Method`,
      cell: (job) => <span className="inline-block max-w-56 whitespace-normal text-xs">{actionLabel(job)}</span>,
    },
    {
      id: 'currentPhase',
      header: t`Current phase`,
      cell: (job) =>
        job.status === 'failed' && job.errorMessage ? (
          <span className="text-danger">{job.errorMessage}</span>
        ) : (
          job.currentPhase
        ),
    },
    {
      id: 'progress',
      header: t`Page progress`,
      cell: (job) => `${job.pagesProcessed} / ${job.totalPages}`,
      className: 'whitespace-nowrap tabular-nums',
    },
    {
      id: 'result',
      header: t`Needs action`,
      cell: (job) =>
        job.result && (
          <div className="flex flex-col items-start gap-1">
            <div className="flex flex-wrap items-center gap-1">
              <StatusPill status={job.result.status} />
              {job.adoptedAt && <StatusPill status="in_use" />}
            </div>
            {job.result.requests > 0 && (
              <span className="text-xs text-fg-muted">{t`${job.result.requests} paid request(s)`}</span>
            )}
          </div>
        ),
    },
    {
      id: 'rerunOf',
      header: t`Re-run of`,
      cell: (job) => (job.rerunOf ? <span className="font-mono text-[11px]">{job.rerunOf}</span> : '—'),
      className: 'text-fg-muted',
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
      cell: (job) => {
        const busy = pendingJobId === job.jobId;
        return (
          <div className="flex flex-wrap gap-2">
            {job.status === 'done' && (
              <button type="button" className={buttonClass} onClick={() => onEdit(job)}>
                {t`Edit`}
              </button>
            )}
            {job.status === 'done' &&
              reruns
                .filter((rerun) => rerun.show(job))
                .map((rerun) => (
                  <button
                    key={rerun.body.action}
                    type="button"
                    className={buttonClass}
                    disabled={busy}
                    onClick={() => onRerun(job, rerun)}
                  >
                    {rerun.label}
                  </button>
                ))}
            {pendingFallback(job) && (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onApproveFallback(job)}>
                {t`Retry with ${pendingFallback(job)?.to ?? ''} (paid)`}
              </button>
            )}
            {job.status === 'failed' && isPaidJob(job) && (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onResume(job)}>
                {t`Resume (may make paid calls)`}
              </button>
            )}
            <button type="button" className={buttonClass} disabled={busy} onClick={() => onDelete(job)}>
              {t`Delete`}
            </button>
          </div>
        );
      },
    },
  ];
}
