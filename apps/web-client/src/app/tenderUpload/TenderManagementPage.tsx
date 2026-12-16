import type { TenderJobProgressResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { DataTable } from '../../components/DataTable';
import { FilePicker } from '../../components/FilePicker';
import { PageShell } from '../../components/PageShell';
import { Muted, Section } from '../../components/Section';
import { StatusPill } from '../../components/StatusPill';
import { TabCard } from '../../components/TabCard';
import { useTenderActions } from '../../hooks/actions/use-tender-actions';
import {
  isPaidJob,
  pendingFallback,
  useTenderAiSettings,
  useTenderJob,
  useTenderJobDraftLocations,
  useTenderJobs,
} from '../../hooks/fetch/use-tender-jobs';
import { useActionLabel, useJobColumns } from './columns';
import { aiAvailable, TenderAiOption } from './components/TenderAiOption';
import { TenderJobEditDialog } from './components/TenderJobEditDialog';
import { TenderKeywordsPanel } from './components/TenderKeywordsPanel';

export type TenderTab = 'upload' | 'done' | 'templates';

const percent = (job: TenderJobProgressResult) =>
  job.totalPages > 0 ? Math.round((job.pagesProcessed / job.totalPages) * 100) : 0;

/**
 * Tender PDF upload and extraction, after the dashboard's `TenderManagementPage`: the upload tab submits PDFs and
 * follows their processing; the finished tab opens a job's drafts for review and upload to the contract.
 */
export function TenderManagementPage({
  contractId,
  tab,
  onTabChange,
}: {
  contractId: string;
  tab: TenderTab;
  onTabChange: (tab: TenderTab) => void;
}) {
  const { t } = useLingui();
  const [editJob, setEditJob] = useState<TenderJobProgressResult>();
  const tabs: { id: TenderTab; label: string }[] = [
    { id: 'upload', label: t({ message: 'Upload', context: 'upload tab' }) },
    { id: 'done', label: t({ message: 'Finished', context: 'upload tab' }) },
    { id: 'templates', label: t({ message: 'Templates', context: 'upload tab' }) },
  ];

  return (
    <PageShell title={t`Tender upload`} description={t`Upload tender PDFs and review jobs in progress and finished.`}>
      <TabCard tabs={tabs} tab={tab} onTabChange={onTabChange}>
        {tab === 'upload' ? (
          <UploadTab contractId={contractId} onReview={setEditJob} />
        ) : tab === 'done' ? (
          <DoneTab contractId={contractId} onEdit={setEditJob} />
        ) : (
          <TenderKeywordsPanel />
        )}
      </TabCard>
      {editJob && <TenderJobEditDialog key={editJob.jobId} job={editJob} onClose={() => setEditJob(undefined)} />}
    </PageShell>
  );
}

function UploadTab({ contractId, onReview }: { contractId: string; onReview: (job: TenderJobProgressResult) => void }) {
  const { t } = useLingui();
  const [files, setFiles] = useState<File[]>([]);
  const [jobId, setJobId] = useState<string>();
  const [useAi, setUseAi] = useState(false);
  // Paid, off by default: when chosen, a free upload may learn tables no template fits.
  const [autoExtractChosen, setAutoExtract] = useState(false);
  const actions = useTenderActions();
  const confirmFallback = useConfirmFallback();
  const ai = useTenderAiSettings();
  const paid = useAi && aiAvailable(ai.settings);
  const autoExtract = !paid && autoExtractChosen && aiAvailable(ai.settings);
  const inProgress = useTenderJobs('in-progress', contractId);
  const { job, error: jobError } = useTenderJob(jobId);
  const phase = !jobId
    ? 'idle'
    : jobError || job?.status === 'failed'
      ? 'error'
      : job?.status === 'done'
        ? 'done'
        : 'processing';
  const working = actions.isSubmitting || phase === 'processing';
  const run = (action: Promise<unknown>) => void action.catch(() => undefined);

  const submit = () => {
    const models = ai.settings;
    if (
      paid &&
      models &&
      !window.confirm(
        t`Run paid AI extraction on ${files.length} file(s)? Discovery model: ${models.discoveryModel ?? '—'}. Extraction model: ${models.extractionModel ?? '—'}.`,
      )
    )
      return;
    if (
      autoExtract &&
      !window.confirm(
        t`Auto extract is on: this upload may make paid model requests to learn tables no template fits. Continue?`,
      )
    )
      return;
    run(
      actions.submitJob(contractId, files, paid ? 'ai' : 'parse', autoExtract).then(({ jobId: submitted }) => {
        setJobId(submitted);
      }),
    );
  };
  const reset = () => {
    setJobId(undefined);
    setFiles([]);
    actions.resetActionState();
  };

  return (
    <div>
      <p className="mb-4 mt-0 text-fg-muted">
        {t`Choose one or more tender PDFs. Location data is extracted for you to review before it is saved.`}
      </p>
      <Section title={t`Choose tender PDF files`}>
        <TenderAiOption
          settings={ai.settings}
          checked={useAi}
          onCheckedChange={setUseAi}
          onModelsChange={(body) => void actions.setAiModels(body).catch(() => undefined)}
          onRefreshModels={() => void ai.refreshModels().catch(() => undefined)}
          onRefreshBudget={() => void ai.refetch()}
          refreshing={ai.fetching}
          disabled={working || actions.isSettingModels}
          error={actions.modelsError ?? ai.error}
        />
        {!paid && (
          <label className="mb-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={autoExtract}
              disabled={!aiAvailable(ai.settings) || working}
              onChange={(event) => setAutoExtract(event.target.checked)}
            />
            <span>
              {t`Auto extract (paid)`}
              <span className="block text-xs text-warning">
                {t`Costs money: when no template fits a table, a model learns its columns and reads schedules that are not tables, without asking. The learned column headers are added to the Templates tab, so later tenders with them are read for free. All results still need review.`}
              </span>
            </span>
          </label>
        )}
        <FilePicker
          id="tender-pdf-upload"
          label={t`Choose PDF files (several allowed)`}
          accept=".pdf,application/pdf"
          multiple
          files={files}
          disabled={working || phase === 'done'}
          onChange={setFiles}
        />
        <button
          type="button"
          className={primaryButtonClass}
          disabled={files.length === 0 || working || phase === 'done'}
          onClick={submit}
        >
          {actions.isSubmitting
            ? t`Submitting…`
            : paid
              ? t`Submit tender with AI (paid, ${files.length})`
              : files.length > 0
                ? t`Submit tender (${files.length})`
                : t`Submit tender`}
        </button>
        <ApiErrorAlert error={actions.error} />
      </Section>

      <Section
        title={t`Processing progress`}
        actions={
          <button
            type="button"
            className={buttonClass}
            disabled={inProgress.fetching}
            onClick={() => void inProgress.refetch()}
          >
            {inProgress.fetching ? t`Syncing…` : t`Sync progress`}
          </button>
        }
      >
        {inProgress.error ? (
          <ApiErrorAlert error={inProgress.error} />
        ) : inProgress.loading ? (
          <Muted>{t({ message: 'Loading…', context: 'tender' })}</Muted>
        ) : !inProgress.jobs?.length ? (
          <Muted>{t`No uploads are being processed.`}</Muted>
        ) : (
          <div className="flex flex-col gap-3">
            {inProgress.jobs.map((item) => (
              <ProgressCard
                key={item.jobId}
                job={item}
                busy={actions.pendingJobId === item.jobId}
                onResume={() => {
                  if (!isPaidJob(item) || window.confirm(t`Resume this job? It may make paid model calls.`))
                    run(actions.resumeJob(item.jobId));
                }}
                onDelete={() => {
                  if (window.confirm(t`Delete this tender job, its draft locations and uploaded files?`))
                    run(actions.deleteJobProgress(item.jobId));
                }}
              />
            ))}
          </div>
        )}
      </Section>

      {phase === 'done' && job && <ExtractionPreview job={job} onReset={reset} onReview={() => onReview(job)} />}
      {phase === 'error' && (
        <div className="mt-4">
          <div role="alert" className="mb-4 rounded-md bg-danger-soft p-4 text-danger">
            ✗ {job?.errorMessage ? t`Processing failed: ${job.errorMessage}` : t`The job's progress could not be read.`}
          </div>
          <ApiErrorAlert error={jobError} />
          <div className="flex flex-wrap gap-3">
            {job && pendingFallback(job) && (
              <button
                type="button"
                className={primaryButtonClass}
                disabled={actions.pendingJobId === job.jobId}
                onClick={() => {
                  if (confirmFallback(job)) run(actions.approveModelFallback(job.jobId));
                }}
              >
                {t`Retry with ${pendingFallback(job)?.to ?? ''} (paid)`}
              </button>
            )}
            <button type="button" className={buttonClass} onClick={reset}>
              {t`Start again`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Ask before a failed job runs again with its discovery model in place of an extraction model that gave no answer. */
function useConfirmFallback() {
  const { t } = useLingui();
  return (job: TenderJobProgressResult) => {
    const fallback = pendingFallback(job);
    return (
      !!fallback &&
      window.confirm(
        t`The extraction model ${fallback.from} gave no answer. Retry this job with the discovery model ${fallback.to}? Answers already received are reused; the remaining steps make paid calls.`,
      )
    );
  };
}

function ProgressCard({
  job,
  busy,
  onResume,
  onDelete,
}: {
  job: TenderJobProgressResult;
  busy: boolean;
  onResume: () => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const actionLabel = useActionLabel();
  const failed = job.status === 'failed';
  const value = percent(job);
  return (
    <div className="rounded-md border border-border bg-bg-subtle p-3">
      <div className="mb-2 flex items-center justify-between gap-3 text-sm text-fg-muted">
        <span className="flex min-w-0 items-center gap-2">
          <StatusPill status={job.status} />
          <span className="truncate">{job.currentPhase}</span>
        </span>
        <span className="whitespace-nowrap tabular-nums">{t`${job.pagesProcessed} / ${job.totalPages} pages`}</span>
      </div>
      <div className="h-3 w-full overflow-hidden rounded-pill bg-bg-active">
        {job.totalPages > 0 || failed ? (
          <div
            className={`h-3 rounded-pill duration-normal ${failed ? 'bg-danger' : 'bg-accent'}`}
            style={{ width: `${failed && !job.totalPages ? 100 : value}%` }}
          />
        ) : (
          <div className="h-3 w-1/3 animate-pulse rounded-pill bg-accent" />
        )}
      </div>
      <p className="mb-0 mt-1 text-right text-xs text-fg-muted">{value}%</p>
      <p className="mb-0 mt-2 text-sm text-fg-muted">{t`Document: ${job.documentName}`}</p>
      <p className="mb-0 mt-1 text-sm text-fg-muted">{t`Method: ${actionLabel(job)}`}</p>
      {failed && (
        <>
          {job.errorMessage && <p className="mb-0 mt-2 text-sm text-danger">{job.errorMessage}</p>}
          <div className="mt-2 flex gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={onResume}>
              {t`Resume`}
            </button>
            <button type="button" className={buttonClass} disabled={busy} onClick={onDelete}>
              {t`Delete`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** The submitted job's drafts, as the dashboard previews a finished upload. */
function ExtractionPreview({
  job,
  onReset,
  onReview,
}: {
  job: TenderJobProgressResult;
  onReset: () => void;
  onReview: () => void;
}) {
  const { t } = useLingui();
  const { locations, loading, error } = useTenderJobDraftLocations(job.jobId);
  const contractNumber = locations?.[0]?.contractNumber;
  const heads = [
    t`Contract Code`,
    t`Contract Name`,
    t`District`,
    t({ message: 'Region', context: 'saferp location field' }),
    t`Division`,
    t`Address`,
  ];
  return (
    <Section title={t`Extraction preview (${locations?.length ?? 0} locations)`}>
      {contractNumber && <p className="mb-3 mt-0 text-sm text-fg-muted">{t`Contract number: ${contractNumber}`}</p>}
      {job.result && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <StatusPill status={job.result.status} />
          {job.result.warnings.map((warning) => (
            <span key={warning} className="text-warning">
              ⚑ {warning}
            </span>
          ))}
        </div>
      )}
      {error ? (
        <ApiErrorAlert error={error} />
      ) : (
        <div className="mb-4 max-h-80 overflow-auto rounded-md border border-border">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-bg-subtle">
              <tr>
                {heads.map((head) => (
                  <th key={head} className="border-b border-border px-3 py-2 text-left text-xs font-500 text-fg-muted">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {locations?.map((draft) => (
                <tr key={draft._id.toHexString()}>
                  <td className="border-b border-border px-3 py-2">{draft.contractualCode || '—'}</td>
                  <td className="border-b border-border px-3 py-2">{draft.contractualName}</td>
                  <td className="border-b border-border px-3 py-2">{draft.district || '—'}</td>
                  <td className="border-b border-border px-3 py-2">{draft.region}</td>
                  <td className="border-b border-border px-3 py-2">{draft.department || '—'}</td>
                  <td className="border-b border-border px-3 py-2 text-fg-muted">{draft.geoAddress || '—'}</td>
                </tr>
              ))}
              {!locations?.length && (
                <tr>
                  <td colSpan={heads.length} className="px-3 py-6 text-center text-fg-muted">
                    {loading ? t({ message: 'Loading…', context: 'tender' }) : t`No locations were extracted.`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={buttonClass} onClick={onReset}>
          {t`Upload again`}
        </button>
        <button type="button" className={buttonClass} disabled={!locations?.length} onClick={onReview}>
          {t`Review and upload to contract`}
        </button>
      </div>
    </Section>
  );
}

function DoneTab({ contractId, onEdit }: { contractId: string; onEdit: (job: TenderJobProgressResult) => void }) {
  const { t } = useLingui();
  const confirmFallback = useConfirmFallback();
  const done = useTenderJobs('done', contractId);
  const actions = useTenderActions();
  const columns = useJobColumns({
    pendingJobId: actions.pendingJobId,
    onEdit,
    onRerun: (job, rerun) => {
      const question = rerun.paid
        ? t`${rerun.label}: queue a new paid job on the same files? This job and its drafts are kept.`
        : t`${rerun.label}: queue a new job on the same files with the current settings and approved templates? It is free unless auto-extract is on. This job and its drafts are kept.`;
      if (window.confirm(question)) void actions.rerunJob(job.jobId, rerun.body).catch(() => undefined);
    },
    onResume: (job) => {
      if (window.confirm(t`Resume this job? It may make paid model calls.`))
        void actions.resumeJob(job.jobId).catch(() => undefined);
    },
    onApproveFallback: (job) => {
      if (confirmFallback(job)) void actions.approveModelFallback(job.jobId).catch(() => undefined);
    },
    onDelete: (job) => {
      if (window.confirm(t`Remove this finished job record, its draft locations and uploaded files?`))
        void actions.deleteJobProgress(job.jobId).catch(() => undefined);
    },
  });
  if (done.error) {
    return (
      <div>
        <ApiErrorAlert error={done.error} />
        <button type="button" className={`${buttonClass} mt-3`} onClick={() => void done.refetch()}>
          {t`Try again`}
        </button>
      </div>
    );
  }
  return (
    <>
      <DataTable
        maxHeight="max-h-[70vh]"
        columns={columns}
        rows={done.jobs}
        rowKey={(job) => job.jobId}
        loading={done.loading}
        empty={t`No finished tenders.`}
        total={t`${done.jobs?.length ?? 0} tender(s)`}
      />
      <ApiErrorAlert error={actions.error} />
    </>
  );
}
