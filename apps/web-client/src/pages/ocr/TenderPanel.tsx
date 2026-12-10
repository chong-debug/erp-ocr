import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import {
  adoptTenderRun,
  confirmLocations,
  ocrKeys,
  type OcrJob,
  type OcrState,
  queueTenderExtraction,
  resumeJob,
  sourceUrl,
  uploadDocument,
} from '../../api/ocrPoc';
import {
  ACTIVE_STATUSES,
  ActiveJobs,
  buttonClass,
  cellClass,
  ErrorText,
  FilePicker,
  JobHistory,
  Muted,
  primaryButtonClass,
  Section,
  StatusPill,
  Table,
  useFormatDate,
} from './shared';

const TENDER_KINDS = new Set(['tender', 'tender-ai']);

/** Tender PDF upload and location extraction, mirroring the dashboard's tender upload page. */
export function TenderPanel({ contractId, state, busy }: { contractId: string; state: OcrState; busy: boolean }) {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ocrKeys.state(contractId) });

  const submit = useMutation({
    mutationFn: async (file: File) => {
      const upload = await uploadDocument(contractId, 'tender', file);
      await queueTenderExtraction(contractId, upload.document.source);
      return upload;
    },
    onSuccess: (upload) => {
      setFiles([]);
      setNotice(upload.message ?? null);
    },
    onSettled: refresh,
  });
  const extractAgain = useMutation({
    mutationFn: (source: string) => queueTenderExtraction(contractId, source),
    onSettled: refresh,
  });
  const adopt = useMutation({ mutationFn: (runId: string) => adoptTenderRun(contractId, runId), onSettled: refresh });
  const confirm = useMutation({ mutationFn: () => confirmLocations(contractId), onSettled: refresh });
  const resume = useMutation({ mutationFn: (job: OcrJob) => resumeJob(job.id), onSettled: refresh });

  const tender = state.documents.find((document) => document.kind === 'tender' && document.active === 1);
  const jobs = state.jobs.filter((job) => TENDER_KINDS.has(job.kind));
  const activeJobs = jobs.filter((job) => ACTIVE_STATUSES.has(job.status));
  const finishedJobs = jobs.filter((job) => !ACTIVE_STATUSES.has(job.status));
  const report = state.tenderRuns.find((run) => run.status !== 'archived_backup');
  const locked = busy || submit.isPending;
  const confirmed = state.contract?.confirmed === 1;

  return (
    <div>
      <Section title={t`Upload tender PDF`}>
        <p className="mb-4 mt-0 text-fg-muted">
          {t`Choose the tender PDF. The location schedule is extracted for you to review and confirm.`}
        </p>
        <FilePicker
          id="tender-pdf-upload"
          label={t`Tender PDF (one file)`}
          accept=".pdf"
          files={files}
          disabled={locked}
          onChange={(selected) => setFiles(selected.slice(0, 1))}
        />
        <button
          type="button"
          className={primaryButtonClass}
          disabled={files.length === 0 || locked}
          onClick={() => files[0] && submit.mutate(files[0])}
        >
          {submit.isPending ? t`Submitting…` : t`Submit tender`}
        </button>
        {notice && <Muted>{notice}</Muted>}
        <ErrorText error={submit.error} />
        {tender && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-fg-muted">
              {t`Current tender:`}{' '}
              <a href={sourceUrl(tender.source)} target="_blank" rel="noopener" className="text-accent">
                {tender.original_name}
              </a>{' '}
              (v{tender.version})
            </span>
            <button
              type="button"
              className={buttonClass}
              disabled={locked || extractAgain.isPending}
              onClick={() => extractAgain.mutate(tender.source)}
            >
              {t`Extract again`}
            </button>
          </div>
        )}
        <ErrorText error={extractAgain.error} />
      </Section>

      <ActiveJobs jobs={activeJobs} emptyText={t`No tender is being processed.`} />

      <Section
        title={report ? t`Extraction preview (${report.report.locations.length} locations)` : t`Extraction preview`}
        actions={
          report && (
            <div className="flex items-center gap-2">
              <StatusPill status={report.status} />
              <button
                type="button"
                className={buttonClass}
                disabled={locked || adopt.isPending || report.status !== 'review_required'}
                onClick={() => adopt.mutate(report.id)}
              >
                {t`Use this list`}
              </button>
            </div>
          )
        }
      >
        {report ? (
          <>
            <p className="mb-3 mt-0 text-sm text-fg-muted">{t`Extracted ${formatDate(report.created_at)}`}</p>
            {report.report.warnings.map((warning) => (
              <p key={warning} className="mb-2 mt-0 text-sm text-warning">
                ⚑ {warning}
              </p>
            ))}
            <Table
              head={[t`Item`, t`Venue name`, t`Region`, t`Structure ID`]}
              empty={report.report.locations.length === 0 ? t`No locations were extracted.` : undefined}
            >
              {report.report.locations.map((location) => (
                <tr key={location.id}>
                  <td className={`${cellClass} whitespace-nowrap`}>{location.item}</td>
                  <td className={cellClass}>{location.name}</td>
                  <td className={cellClass}>{location.region || '—'}</td>
                  <td className={cellClass}>{location.structureId || '—'}</td>
                </tr>
              ))}
            </Table>
          </>
        ) : (
          <Muted>{t`Submit a tender to see extracted locations.`}</Muted>
        )}
        <ErrorText error={adopt.error} />
      </Section>

      <Section
        title={t`Contract locations (${state.locations.length})`}
        actions={
          <div className="flex items-center gap-2">
            <StatusPill status={confirmed ? 'completed' : 'awaiting_review'} />
            <button
              type="button"
              className={buttonClass}
              disabled={locked || confirm.isPending || confirmed || state.locations.length === 0}
              onClick={() => confirm.mutate()}
            >
              {confirmed ? t`List confirmed` : t`Confirm list`}
            </button>
          </div>
        }
      >
        <Table
          head={[t`Item`, t`Venue name`, t`Region`]}
          empty={state.locations.length === 0 ? t`No locations adopted yet.` : undefined}
        >
          {state.locations.map((location) => (
            <tr key={location.id}>
              <td className={`${cellClass} whitespace-nowrap`}>{location.item}</td>
              <td className={cellClass}>{location.name}</td>
              <td className={cellClass}>{location.region || '—'}</td>
            </tr>
          ))}
        </Table>
        <ErrorText error={confirm.error} />
      </Section>

      <JobHistory
        jobs={finishedJobs}
        onResume={(job) => resume.mutate(job)}
        resumingId={resume.isPending ? (resume.variables?.id ?? null) : null}
        disabled={locked}
        error={resume.error}
      />
    </div>
  );
}
