import type { ServiceContract } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { FilePicker } from '../../components/FilePicker';
import { Card, PageShell } from '../../components/PageShell';
import { Muted, Section } from '../../components/Section';
import { StatusPill } from '../../components/StatusPill';
import { useServiceContract } from '../../hooks/fetch/use-service-contracts';
import {
  createContract as createPocContract,
  exportUrl,
  ocrKeys,
  type OcrJob,
  type OcrState,
  type OcrUploadResult,
  queueCertificateOcr,
  resumeJob,
  sourceUrl,
  stateQuery,
  uploadDocument,
} from '../../lib/ocr-poc/queries';
import { ACTIVE_STATUSES, ActiveJobs, cellClass, ErrorText, JobHistory, Table } from './components';

const FS251_KINDS = new Set(['certificates', 'vision']);
const MAX_FILES = 100;

interface Receipt {
  name: string;
  result?: OcrUploadResult;
  error?: string;
}

/** FS251 certificate upload and OCR against the PoC, for a contract the PoC knows. */
function Fs251Panel({ contractId, state, busy }: { contractId: string; state: OcrState; busy: boolean }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const visionModel = state.ai.selections?.fs251Vision ?? undefined;
  const visionAvailable = state.ai.configured && Boolean(visionModel);
  const [useVision, setUseVision] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ocrKeys.state(contractId) });

  const submit = useMutation({
    mutationFn: async (selected: File[]) => {
      const uploaded: Receipt[] = [];
      // The PoC stores one file per request; upload sequentially so receipts keep their order.
      for (const file of selected) {
        try {
          uploaded.push({ name: file.name, result: await uploadDocument(contractId, 'certificates', file) });
        } catch (error) {
          uploaded.push({ name: file.name, error: error instanceof Error ? error.message : String(error) });
        }
      }
      setReceipts(uploaded);
      const sources = uploaded.flatMap((receipt) =>
        receipt.result?.document.active ? [receipt.result.document.source] : [],
      );
      if (sources.length > 0)
        await queueCertificateOcr(contractId, sources, !(useVision && visionAvailable), visionModel);
    },
    onSuccess: () => setFiles([]),
    onSettled: refresh,
  });
  const resume = useMutation({ mutationFn: (job: OcrJob) => resumeJob(job.id), onSettled: refresh });

  const start = () => {
    if (files.length === 0) return;
    if (
      useVision &&
      visionAvailable &&
      !window.confirm(t`Run paid vision OCR with ${visionModel} on ${files.length} file(s), up to 80 pages each?`)
    )
      return;
    submit.mutate(files);
  };

  const jobs = state.jobs.filter((job) => FS251_KINDS.has(job.kind));
  const activeJobs = jobs.filter((job) => ACTIVE_STATUSES.has(job.status));
  const finishedJobs = jobs.filter((job) => !ACTIVE_STATUSES.has(job.status));
  const records = state.observations.filter((observation) => !observation.superseded);
  const names = new Map(state.documents.map((document) => [document.source, document.original_name]));
  const locked = busy || submit.isPending;

  return (
    <div>
      <Section title={t`Upload FS251 certificates`}>
        <p className="mb-4 mt-0 text-fg-muted">
          {t`Choose one or more FS251 PDFs or images. Location details are extracted for you to review.`}
        </p>
        <FilePicker
          id="fs251-upload"
          label={t`FS251 files (PDF, PNG, JPG, WebP; multiple allowed)`}
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          multiple
          files={files}
          disabled={locked}
          onChange={(selected) => setFiles(selected.slice(0, MAX_FILES))}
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
          {submit.isPending ? t`Uploading…` : files.length > 0 ? t`Submit FS251 (${files.length})` : t`Submit FS251`}
        </button>
        <ErrorText error={submit.error} />
        {receipts.length > 0 && (
          <ul className="mb-0 mt-4 flex flex-col gap-1 pl-5 text-sm">
            {receipts.map((receipt) => (
              <li key={receipt.name} className={receipt.error ? 'text-danger' : 'text-fg-muted'}>
                {receipt.name}: {receipt.error ?? receipt.result?.message ?? receipt.result?.action}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <ActiveJobs jobs={activeJobs} emptyText={t`No FS251 files are being processed.`} />

      <Section title={t`Extracted records (${records.length})`}>
        <Table
          head={[t`Serial number`, t`Client name`, t`Premises / address`, t`Source`, t`Match`]}
          empty={records.length === 0 ? t`No FS251 records yet.` : undefined}
        >
          {records.map((record) => (
            <tr key={record.id}>
              <td className={`${cellClass} whitespace-nowrap`}>{record.serial ?? '—'}</td>
              <td className={cellClass}>{record.client || '—'}</td>
              <td className={cellClass}>
                {record.premises || '—'}
                {record.warnings.map((warning) => (
                  <span key={warning} className="mt-1 block text-xs text-warning">
                    ⚑ {warning}
                  </span>
                ))}
              </td>
              <td className={cellClass}>
                <a href={sourceUrl(record.source, record.page)} target="_blank" rel="noopener" className="text-accent">
                  {names.get(record.source) ?? record.source}
                </a>
                <span className="block text-xs text-fg-muted">{t`Page ${record.page}`}</span>
              </td>
              <td className={cellClass}>
                <StatusPill status={record.match?.status ?? 'unmatched'} />
              </td>
            </tr>
          ))}
        </Table>
        {state.contract?.confirmed !== 1 && records.length > 0 && (
          <div className="mt-3">
            <Muted>{t`Matching starts after the tender location list is confirmed.`}</Muted>
          </div>
        )}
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

/**
 * FS251 upload, after the dashboard's `Fs251ManagementPage`. FS251 extraction still runs on the standalone SAIF OCR
 * PoC, which keys contracts by their job number; the PoC is asked to add the contract when it does not know it.
 */
export function Fs251ManagementPage({ contractId }: { contractId: string }) {
  const { t } = useLingui();
  const { serviceContract } = useServiceContract(contractId);
  return (
    <PageShell title={t`FS251 upload`} description={t`Upload FS251 PDFs and review the extracted records.`}>
      <Card>{serviceContract && <Fs251Content contract={serviceContract} />}</Card>
    </PageShell>
  );
}

function Fs251Content({ contract }: { contract: ServiceContract }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const pocId = contract.jobNumber;
  const state = useQuery(stateQuery(pocId));
  const register = useMutation({
    mutationFn: () => createPocContract({ number: pocId, title: contract.name }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ocrKeys.state(pocId) }),
  });

  if (state.isPending) return <Muted>{t`Loading…`}</Muted>;
  if (state.isError) {
    return (
      <div>
        <Muted>{t`The OCR PoC could not be reached. FS251 extraction still runs there.`}</Muted>
        <ErrorText error={state.error} />
      </div>
    );
  }
  if (!state.data.contract) {
    return (
      <div>
        <Muted>{t`FS251 extraction still runs on the OCR PoC, which does not know this contract yet.`}</Muted>
        <button
          type="button"
          className={`${buttonClass} mt-3`}
          disabled={register.isPending}
          onClick={() => register.mutate()}
        >
          {t`Add this contract to the OCR PoC`}
        </button>
        <ErrorText error={register.error} />
      </div>
    );
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Muted>{t`FS251 extraction still runs on the OCR PoC.`}</Muted>
        <a className={`${buttonClass} no-underline`} href={exportUrl(pocId)} download>
          {t`Export JSON`}
        </a>
      </div>
      <Fs251Panel contractId={pocId} state={state.data} busy={state.data.activeTasks.length > 0} />
    </>
  );
}
