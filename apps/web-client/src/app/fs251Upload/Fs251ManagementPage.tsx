import type { Fs251JobProgressResult, Fs251RecordResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { DataTable } from '../../components/DataTable';
import { Dialog } from '../../components/Dialog';
import { FilePicker } from '../../components/FilePicker';
import { PageShell } from '../../components/PageShell';
import { Muted, Section } from '../../components/Section';
import { TabCard } from '../../components/TabCard';
import { FS251_MAX_FILE_PAGES, FS251_MAX_FILES, useFs251Actions } from '../../hooks/actions/use-fs251-actions';
import { useContractualLocations } from '../../hooks/fetch/use-contractual-locations';
import { useFs251Jobs, useFs251Records, useFs251VisionSettings } from '../../hooks/fetch/use-fs251';
import { useServiceContract } from '../../hooks/fetch/use-service-contracts';
import { fs251ExportUrl } from '../../lib/core-server/client';
import { useFs251JobColumns, useRecordColumns } from './columns';
import { ProgressJobs, RecordReviewDialog, UploadReceipts, VisionOption } from './components';

export type Fs251Tab = 'upload' | 'done';

/** Shown until the tender location list is confirmed, since records are matched against that list. */
function MatchingNote({ confirmed }: { confirmed: boolean }) {
  const { t } = useLingui();
  if (confirmed) return null;
  return (
    <div className="mt-3">
      <Muted>{t`Matching starts after the tender location list is confirmed.`}</Muted>
    </div>
  );
}

/** Choose FS251 files, submit them for extraction and follow the jobs in progress. */
function UploadTab({ contractId }: { contractId: string }) {
  const { t } = useLingui();
  const actions = useFs251Actions();
  const inProgress = useFs251Jobs('in-progress', contractId);
  const visionSettings = useFs251VisionSettings();
  const { settings } = visionSettings;
  const [files, setFiles] = useState<File[]>([]);
  const [useVision, setUseVision] = useState(false);
  const vision = useVision && Boolean(settings?.configured && settings.model);
  const locked = actions.isSubmitting;

  const start = () => {
    if (files.length === 0) return;
    const model = settings?.model;
    if (
      vision &&
      !window.confirm(
        t`Run paid vision OCR with ${model} on ${files.length} file(s), up to ${FS251_MAX_FILE_PAGES} pages each?`,
      )
    )
      return;
    actions.submitJob(contractId, files, vision ? 'vision' : 'local').then(
      () => setFiles([]),
      () => undefined,
    );
  };

  return (
    <>
      <p className="mb-4 mt-0 text-fg-muted">
        {t`Choose one or more FS251 PDFs or images. Location details are extracted for you to review.`}
      </p>
      <Section title={t`Choose FS251 files`}>
        <VisionOption
          settings={settings}
          checked={useVision}
          onCheckedChange={setUseVision}
          onModelChange={(model) => void actions.setVisionModel(model).catch(() => undefined)}
          onRefreshBudget={() => void visionSettings.refetch()}
          refreshing={visionSettings.fetching}
          loading={visionSettings.loading}
          disabled={locked || actions.isSettingModel}
          error={actions.visionModelError ?? visionSettings.error}
        />
        <FilePicker
          id="fs251-upload"
          label={t`FS251 files (PDF, PNG, JPG, WebP; multiple allowed)`}
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          multiple
          files={files}
          disabled={locked}
          onChange={(selected) => setFiles(selected.slice(0, FS251_MAX_FILES))}
        />
        <button type="button" className={primaryButtonClass} disabled={files.length === 0 || locked} onClick={start}>
          {actions.isSubmitting
            ? t`Uploading…`
            : files.length > 0
              ? t`Submit FS251 (${files.length})`
              : t`Submit FS251`}
        </button>
        <ApiErrorAlert error={actions.submitError} />
        {actions.submission && (
          <>
            <UploadReceipts receipts={actions.submission.receipts} />
            {actions.submission.jobId === null && (
              <Muted>{t`Every file was uploaded before, so no job was queued.`}</Muted>
            )}
          </>
        )}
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
          <Muted>{t`Loading…`}</Muted>
        ) : (
          <ProgressJobs
            jobs={inProgress.jobs ?? []}
            onResume={(job) => void actions.resumeJob(job.jobId).catch(() => undefined)}
            onDelete={(job) => {
              if (window.confirm(t`Delete this FS251 job? Its records and uploaded files are kept.`))
                void actions.deleteJob(job.jobId).catch(() => undefined);
            }}
            resumingJobId={actions.resumingJobId}
            deletingJobId={actions.deletingJobId}
            disabled={locked}
          />
        )}
        <ApiErrorAlert error={actions.resumeError ?? actions.deleteError} />
      </Section>
    </>
  );
}

/** The records of the files one finished job read, opened from its row; each record opens for review. */
function JobRecordsDialog({
  job,
  records,
  onReview,
  onClose,
}: {
  job: Fs251JobProgressResult;
  records: readonly Fs251RecordResult[];
  onReview: (record: Fs251RecordResult) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const columns = useRecordColumns(onReview);
  // The job's files, not only the pages it wrote: pages read before, or corrected, stay reachable from a re-upload.
  const files = new Set(job.files.map((file) => file.toHexString()));
  const rows = records.filter((record) => files.has(record.file.toHexString()));
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={t`Extracted records (${rows.length})`}
      description={job.documentName}
      footer={
        <button type="button" className={buttonClass} onClick={onClose}>
          {t`Close`}
        </button>
      }
    >
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(record) => record._id.toHexString()}
        empty={t`No FS251 records yet.`}
      />
    </Dialog>
  );
}

/** Finished FS251 jobs in one table; each row opens the records it read, and each record opens for review. */
function DoneTab({ contractId, confirmed }: { contractId: string; confirmed: boolean }) {
  const { t } = useLingui();
  const done = useFs251Jobs('done', contractId);
  const { records, error: recordsError } = useFs251Records(contractId);
  const { locations } = useContractualLocations(contractId);
  const actions = useFs251Actions();
  const [viewing, setViewing] = useState<Fs251JobProgressResult>();
  const [reviewingId, setReviewingId] = useState<string>();
  const columns = useFs251JobColumns(setViewing);
  // Follow the record through refreshes, so the dialog shows the result of each decision.
  const reviewing = records?.find((record) => record._id.toHexString() === reviewingId);

  const openReview = (record: Fs251RecordResult) => {
    actions.resetReview();
    setReviewingId(record._id.toHexString());
  };
  return (
    <>
      <ApiErrorAlert error={done.error ?? recordsError} />
      <DataTable
        columns={columns}
        rows={done.jobs}
        loading={done.loading}
        rowKey={(job) => job.jobId}
        total={t`${done.jobs?.length ?? 0} FS251 job(s)`}
        toolbar={
          <a className={`${buttonClass} no-underline`} href={fs251ExportUrl(contractId)} download>
            {t`Export JSON`}
          </a>
        }
        empty={t`No finished FS251 jobs.`}
      />
      <MatchingNote confirmed={confirmed} />
      {viewing && (
        <JobRecordsDialog
          job={viewing}
          records={records ?? []}
          onReview={openReview}
          onClose={() => setViewing(undefined)}
        />
      )}
      {reviewing && (
        <RecordReviewDialog
          key={reviewing._id.toHexString()}
          record={reviewing}
          locations={locations ?? []}
          confirmed={confirmed}
          busy={actions.isReviewing}
          error={actions.reviewError}
          onDecide={(decision) => void actions.decideRecord(decision).catch(() => undefined)}
          onCorrect={(correction) => void actions.correctRecord(correction).catch(() => undefined)}
          onCorrectRows={(correction) => actions.correctRecord(correction)}
          onSelectGeography={(evidenceId, candidateId) =>
            void actions
              .selectGeography({ recordId: reviewing._id.toHexString(), evidenceId, candidateId })
              .catch(() => undefined)
          }
          onClose={() => setReviewingId(undefined)}
        />
      )}
    </>
  );
}

/**
 * FS251 upload, after the dashboard's `Fs251ManagementPage`: the upload tab submits files and follows their
 * processing; the finished tab lists finished jobs and opens their records for review.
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
  const tabs: { id: Fs251Tab; label: string }[] = [
    { id: 'upload', label: t({ message: 'Upload', context: 'upload tab' }) },
    { id: 'done', label: t({ message: 'Finished', context: 'upload tab' }) },
  ];
  return (
    <PageShell title={t`FS251 upload`} description={t`Upload FS251 PDFs and review the extracted records.`}>
      <TabCard tabs={tabs} tab={tab} onTabChange={onTabChange}>
        {tab === 'upload' ? (
          <UploadTab contractId={contractId} />
        ) : (
          <DoneTab contractId={contractId} confirmed={Boolean(serviceContract?.locationsConfirmedAt)} />
        )}
      </TabCard>
    </PageShell>
  );
}
