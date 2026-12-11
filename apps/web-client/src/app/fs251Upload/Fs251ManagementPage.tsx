import type { ServiceContract } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { DataTable } from '../../components/DataTable';
import { Dialog } from '../../components/Dialog';
import { FilePicker } from '../../components/FilePicker';
import { Card, PageShell } from '../../components/PageShell';
import { Muted, Section } from '../../components/Section';
import { TabCard } from '../../components/TabCard';
import { FS251_MAX_FILE_PAGES, FS251_MAX_FILES, useFs251Actions } from '../../hooks/actions/use-fs251-actions';
import { useOcrPocState } from '../../hooks/fetch/use-ocr-poc-state';
import { useServiceContract } from '../../hooks/fetch/use-service-contracts';
import { exportUrl, jobSources, type OcrState } from '../../lib/ocr-poc/client';
import { type Fs251FinishedJob, useFs251JobColumns, useObservationColumns } from './columns';
import { ACTIVE_STATUSES, ErrorText, ProgressJobs, STOPPED_STATUSES } from './components';

export type Fs251Tab = 'upload' | 'done';

/** PoC job kinds that read FS251 certificates. */
const FS251_KINDS = new Set(['certificates', 'vision']);

/** Shown until the tender location list is confirmed, since the PoC matches records against that list. */
function MatchingNote({ state }: { state: OcrState }) {
  const { t } = useLingui();
  if (state.contract?.confirmed === 1) return null;
  return (
    <div className="mt-3">
      <Muted>{t`Matching starts after the tender location list is confirmed.`}</Muted>
    </div>
  );
}

/** Choose FS251 files, submit them for OCR and follow the jobs in progress. */
function UploadTab({
  pocContractId,
  state,
  syncing,
  onSync,
}: {
  pocContractId: string;
  state: OcrState;
  syncing: boolean;
  onSync: () => void;
}) {
  const { t } = useLingui();
  const actions = useFs251Actions(pocContractId);
  const [files, setFiles] = useState<File[]>([]);
  const [useVision, setUseVision] = useState(false);
  const visionModel = state.ai.selections?.fs251Vision ?? undefined;
  const visionAvailable = state.ai.configured && Boolean(visionModel);
  const locked = state.activeTasks.length > 0 || actions.isSubmitting;
  const progressJobs = state.jobs.filter(
    (job) => FS251_KINDS.has(job.kind) && (ACTIVE_STATUSES.has(job.status) || STOPPED_STATUSES.has(job.status)),
  );

  const start = () => {
    if (files.length === 0) return;
    const model = useVision && visionAvailable ? visionModel : undefined;
    const pages = FS251_MAX_FILE_PAGES;
    if (
      model &&
      !window.confirm(t`Run paid vision OCR with ${model} on ${files.length} file(s), up to ${pages} pages each?`)
    )
      return;
    actions.submitCertificates(files, model).then(
      () => setFiles([]),
      () => undefined,
    );
  };

  const submission = actions.submission;
  return (
    <>
      <p className="mb-4 mt-0 text-fg-muted">
        {t`Choose one or more FS251 PDFs or images. Location details are extracted for you to review.`}
      </p>
      <Section title={t`Choose FS251 files`}>
        <FilePicker
          id="fs251-upload"
          label={t`FS251 files (PDF, PNG, JPG, WebP; multiple allowed)`}
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          multiple
          files={files}
          disabled={locked}
          onChange={(selected) => setFiles(selected.slice(0, FS251_MAX_FILES))}
        />
        <label className="mb-4 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={useVision && visionAvailable}
            disabled={!visionAvailable || locked}
            onChange={(event) => setUseVision(event.target.checked)}
          />
          <span>
            {t`Use the vision model (paid)`}
            <span className="block text-xs text-fg-muted">
              {visionAvailable
                ? t`Model: ${visionModel}. Without it, only free local reference OCR runs.`
                : t`Unavailable: configure OpenRouter and choose an FS251 vision model in the PoC. Local reference OCR runs instead.`}
            </span>
          </span>
        </label>
        <button type="button" className={primaryButtonClass} disabled={files.length === 0 || locked} onClick={start}>
          {actions.isSubmitting
            ? t`Uploading…`
            : files.length > 0
              ? t`Submit FS251 (${files.length})`
              : t`Submit FS251`}
        </button>
        <ErrorText error={submission?.queueError} />
        {submission && submission.receipts.length > 0 && (
          <ul className="mb-0 mt-4 flex flex-col gap-1 pl-5 text-sm">
            {submission.receipts.map((receipt) => (
              <li key={receipt.name} className={receipt.error ? 'text-danger' : 'text-fg-muted'}>
                {receipt.name}: {receipt.error ?? receipt.result?.message ?? receipt.result?.action}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title={t`Processing progress`}
        actions={
          <button type="button" className={buttonClass} disabled={syncing} onClick={onSync}>
            {syncing ? t`Syncing…` : t`Sync progress`}
          </button>
        }
      >
        <ProgressJobs
          jobs={progressJobs}
          onResume={(job) => void actions.resumeJob(job.id).catch(() => undefined)}
          resumingJobId={actions.resumingJobId}
          disabled={locked}
        />
        <ErrorText error={actions.resumeError} />
      </Section>
    </>
  );
}

/** The records one finished job extracted, opened from its row. */
function JobRecordsDialog({
  finished,
  state,
  onClose,
}: {
  finished: Fs251FinishedJob;
  state: OcrState;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const fileNames = new Map(state.documents.map((document) => [document.source, document.original_name]));
  const columns = useObservationColumns(fileNames);
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={t`Extracted records (${finished.records.length})`}
      description={finished.job.id}
      footer={
        <button type="button" className={buttonClass} onClick={onClose}>
          {t`Close`}
        </button>
      }
    >
      <DataTable
        columns={columns}
        rows={finished.records}
        rowKey={(record) => record.id}
        empty={t`No FS251 records yet.`}
      />
      <MatchingNote state={state} />
    </Dialog>
  );
}

/** Finished FS251 jobs in one table; each row opens the records its files produced. */
function DoneTab({ pocContractId, state }: { pocContractId: string; state: OcrState }) {
  const { t } = useLingui();
  const [viewing, setViewing] = useState<Fs251FinishedJob>();
  const columns = useFs251JobColumns(setViewing);
  const records = state.observations.filter((observation) => !observation.superseded);
  const finished = state.jobs
    .filter((job) => FS251_KINDS.has(job.kind) && !ACTIVE_STATUSES.has(job.status) && !STOPPED_STATUSES.has(job.status))
    .map((job): Fs251FinishedJob => {
      const sources = jobSources(job);
      return { job, sources, records: records.filter((record) => sources.includes(record.source)) };
    });
  return (
    <>
      <DataTable
        columns={columns}
        rows={finished}
        rowKey={({ job }) => job.id}
        total={t`${finished.length} FS251 job(s)`}
        toolbar={
          <a className={`${buttonClass} no-underline`} href={exportUrl(pocContractId)} download>
            {t`Export JSON`}
          </a>
        }
        empty={t`No finished FS251 jobs.`}
      />
      <MatchingNote state={state} />
      {viewing && <JobRecordsDialog finished={viewing} state={state} onClose={() => setViewing(undefined)} />}
    </>
  );
}

/** Asks the PoC to add a contract it does not know yet. */
function RegisterWithPoc({ contract }: { contract: ServiceContract }) {
  const { t } = useLingui();
  const actions = useFs251Actions(contract.jobNumber);
  return (
    <Card>
      <Muted>{t`FS251 extraction still runs on the OCR PoC, which does not know this contract yet.`}</Muted>
      <button
        type="button"
        className={`${buttonClass} mt-3`}
        disabled={actions.isRegistering}
        onClick={() => void actions.registerContract(contract.name).catch(() => undefined)}
      >
        {t`Add this contract to the OCR PoC`}
      </button>
      <ErrorText error={actions.registerError} />
    </Card>
  );
}

/** The PoC keys contracts by their job number. */
function Fs251Content({
  contract,
  tab,
  onTabChange,
}: {
  contract: ServiceContract;
  tab: Fs251Tab;
  onTabChange: (tab: Fs251Tab) => void;
}) {
  const { t } = useLingui();
  const pocContractId = contract.jobNumber;
  const { state, loading, fetching, error, refetch } = useOcrPocState(pocContractId);
  const tabs: { id: Fs251Tab; label: string }[] = [
    { id: 'upload', label: t({ message: 'Upload', context: 'upload tab' }) },
    { id: 'done', label: t({ message: 'Finished', context: 'upload tab' }) },
  ];

  if (loading)
    return (
      <Card>
        <Muted>{t`Loading…`}</Muted>
      </Card>
    );
  if (error || state === undefined) {
    return (
      <Card>
        <Muted>{t`The OCR PoC could not be reached. FS251 extraction still runs there.`}</Muted>
        <ErrorText error={error} />
      </Card>
    );
  }
  if (!state?.contract) return <RegisterWithPoc contract={contract} />;
  return (
    <TabCard tabs={tabs} tab={tab} onTabChange={onTabChange}>
      {tab === 'upload' ? (
        <UploadTab pocContractId={pocContractId} state={state} syncing={fetching} onSync={() => void refetch()} />
      ) : (
        <DoneTab pocContractId={pocContractId} state={state} />
      )}
    </TabCard>
  );
}

/**
 * FS251 upload, after the dashboard's `Fs251ManagementPage`: the upload tab submits files and follows their
 * processing; the finished tab lists finished jobs and opens their records. FS251 extraction still runs on the
 * standalone SAIF OCR PoC; the PoC is asked to add the contract when it does not know it.
 */
export function Fs251ManagementPage({
  contractId,
  tab,
  onTabChange,
}: {
  contractId: string;
  tab: Fs251Tab;
  onTabChange: (tab: Fs251Tab) => void;
}) {
  const { t } = useLingui();
  const { serviceContract } = useServiceContract(contractId);
  return (
    <PageShell title={t`FS251 upload`} description={t`Upload FS251 PDFs and review the extracted records.`}>
      {serviceContract && <Fs251Content contract={serviceContract} tab={tab} onTabChange={onTabChange} />}
    </PageShell>
  );
}
