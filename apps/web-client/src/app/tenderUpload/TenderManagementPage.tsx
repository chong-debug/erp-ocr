import type { ServiceContract, TenderJobProgressResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { DataTable } from '../../components/DataTable';
import { FilePicker } from '../../components/FilePicker';
import { Muted, Section } from '../../components/Section';
import { StatusPill } from '../../components/StatusPill';
import { useContractualLocationActions } from '../../hooks/actions/use-contractual-location-actions';
import { useTenderActions } from '../../hooks/actions/use-tender-actions';
import { useContractualLocations } from '../../hooks/fetch/use-contractual-locations';
import { isActiveJob, useTenderJobDraftLocations, useTenderJobs } from '../../hooks/fetch/use-tender-jobs';
import { useFormatDate } from '../../hooks/use-format-date';
import { createJobColumns } from './columns';
import { createContractualLocationColumns, createDraftLocationColumns } from './locationColumns';

function JobProgressBar({ job }: { job: TenderJobProgressResult }) {
  const percent = job.totalPages > 0 ? Math.round((job.pagesProcessed / job.totalPages) * 100) : 0;
  return (
    <div className="rounded-md border border-border bg-bg-subtle p-3">
      <div className="mb-2 flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-fg-muted">
          {job.documentName} · {job.currentPhase}
        </span>
        <StatusPill status={job.status} />
      </div>
      <div className="h-2 w-full overflow-hidden rounded-pill bg-bg-active">
        {job.totalPages > 0 ? (
          <div className="h-2 rounded-pill bg-accent duration-normal" style={{ width: `${percent}%` }} />
        ) : (
          <div className="h-2 w-1/3 animate-pulse rounded-pill bg-accent" />
        )}
      </div>
    </div>
  );
}

function ExtractionPreview({
  job,
  locked,
  onAdopt,
}: {
  job: TenderJobProgressResult;
  locked: boolean;
  onAdopt: () => void;
}) {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  const { locations, loading, error } = useTenderJobDraftLocations(job.jobId);
  const result = job.result;
  return (
    <Section
      title={t`Extraction preview (${result?.locationCount ?? 0} locations)`}
      actions={
        result && (
          <div className="flex items-center gap-2">
            <StatusPill status={result.status} />
            <button
              type="button"
              className={buttonClass}
              disabled={locked || result.status !== 'review_required' || !!job.adoptedAt}
              onClick={onAdopt}
            >
              {job.adoptedAt ? t`List in use` : t`Use this list`}
            </button>
          </div>
        )
      }
    >
      <p className="mb-3 mt-0 text-sm text-fg-muted">
        {t`Extracted ${formatDate(job.createdAt.toISOString())} from ${job.documentName}`}
      </p>
      {result?.warnings.map((warning) => (
        <p key={warning} className="mb-2 mt-0 text-sm text-warning">
          ⚑ {warning}
        </p>
      ))}
      {error ? (
        <ApiErrorAlert error={error} />
      ) : (
        <DataTable
          columns={createDraftLocationColumns()}
          rows={locations}
          rowKey={(draft) => draft._id.toHexString()}
          empty={loading ? t({ message: 'Loading…', context: 'tender' }) : t`No locations were extracted.`}
        />
      )}
    </Section>
  );
}

/** Tender PDF upload and location extraction, after the dashboard's `TenderManagementPage`. */
export function TenderManagementPage({ contract }: { contract: ServiceContract }) {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  const contractId = contract._id.toHexString();
  const [files, setFiles] = useState<File[]>([]);
  const [viewJobId, setViewJobId] = useState<string>();
  const inProgress = useTenderJobs('in-progress', contractId);
  const done = useTenderJobs('done', contractId);
  const { locations, error: locationsError } = useContractualLocations(contractId);
  const { submitJob, resumeJob, deleteJobProgress, adoptJobDraftLocations, pendingJobId, isLoading, error } =
    useTenderActions();
  const confirmAction = useContractualLocationActions();

  const activeJobs = inProgress.jobs?.filter(isActiveJob) ?? [];
  const failedJobs = inProgress.jobs?.filter((job) => job.status === 'failed') ?? [];
  const previewJob = done.jobs?.find((job) => job.jobId === viewJobId) ?? done.jobs?.[0];
  const confirmed = !!contract.locationsConfirmedAt;
  // Actions fail visibly instead of rejecting unhandled; the hook keeps the error for display.
  const run = (action: Promise<unknown>) => void action.catch(() => undefined);
  const jobColumns = createJobColumns({
    formatDate,
    pendingJobId,
    onView: (job) => setViewJobId(job.jobId),
    onResume: (job) => run(resumeJob(job.jobId)),
    onDelete: (job) => {
      if (window.confirm(t`Delete this tender job, its draft locations and uploaded files?`)) {
        run(deleteJobProgress(job.jobId));
      }
    },
  });

  return (
    <div>
      <Section title={t`Upload tender PDF`}>
        <p className="mb-4 mt-0 text-fg-muted">
          {t`Choose the tender PDFs. The location schedule is extracted for you to review and confirm.`}
        </p>
        <FilePicker
          id="tender-pdf-upload"
          label={t`Tender PDFs`}
          accept=".pdf,application/pdf"
          multiple
          files={files}
          disabled={isLoading}
          onChange={setFiles}
        />
        <button
          type="button"
          className={primaryButtonClass}
          disabled={files.length === 0 || isLoading}
          onClick={() => run(submitJob(contractId, files).then(() => setFiles([])))}
        >
          {isLoading ? t`Submitting…` : t`Submit tender`}
        </button>
        <ApiErrorAlert error={error} />
      </Section>

      <Section title={t({ message: 'Processing', context: 'tender' })}>
        {inProgress.error ? (
          <ApiErrorAlert error={inProgress.error} />
        ) : activeJobs.length === 0 && failedJobs.length === 0 ? (
          <Muted>{t`No tender is being processed.`}</Muted>
        ) : (
          <div className="flex flex-col gap-3">
            {activeJobs.map((job) => (
              <JobProgressBar key={job.jobId} job={job} />
            ))}
            {failedJobs.length > 0 && <DataTable columns={jobColumns} rows={failedJobs} rowKey={(job) => job.jobId} />}
          </div>
        )}
      </Section>

      {previewJob ? (
        <ExtractionPreview
          key={previewJob.jobId}
          job={previewJob}
          locked={isLoading}
          onAdopt={() => run(adoptJobDraftLocations(previewJob.jobId))}
        />
      ) : (
        <Section title={t`Extraction preview`}>
          <Muted>{t`Submit a tender to see extracted locations.`}</Muted>
        </Section>
      )}

      <Section
        title={t`Contract locations (${locations?.length ?? 0})`}
        actions={
          <div className="flex items-center gap-2">
            <StatusPill status={confirmed ? 'done' : 'awaiting_review'} />
            <button
              type="button"
              className={buttonClass}
              disabled={confirmAction.isLoading || confirmed || !locations?.length}
              onClick={() => run(confirmAction.confirmContractualLocations(contractId))}
            >
              {confirmed ? t`List confirmed` : t`Confirm list`}
            </button>
          </div>
        }
      >
        {locationsError ? (
          <ApiErrorAlert error={locationsError} />
        ) : (
          <DataTable
            columns={createContractualLocationColumns()}
            rows={locations}
            rowKey={(location) => location._id.toHexString()}
            empty={locations ? t`No locations adopted yet.` : undefined}
          />
        )}
        <ApiErrorAlert error={confirmAction.error} />
      </Section>

      <Section title={t({ message: 'Finished jobs', context: 'tender' })}>
        {done.error ? (
          <ApiErrorAlert error={done.error} />
        ) : (
          <DataTable
            columns={jobColumns}
            rows={done.jobs}
            rowKey={(job) => job.jobId}
            empty={done.jobs ? t({ message: 'No finished jobs yet.', context: 'tender' }) : undefined}
          />
        )}
      </Section>
    </div>
  );
}
