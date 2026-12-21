import type { Fs251VisionSettingsResult } from '@erp-ocr/contract/core';
import type {
  ContractualLocation,
  Fs251JobProgressResult,
  Fs251RecordResult,
  Fs251UploadAction,
  Fs251UploadReceipt,
} from '@erp-ocr/schema';
import { LocationType } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { Dialog } from '../../components/Dialog';
import { inputClass } from '../../components/Field';
import { InspectionItems } from '../../components/InspectionItems';
import { Muted } from '../../components/Section';
import { StatusPill } from '../../components/StatusPill';
import type { Fs251Correction, Fs251Decision } from '../../hooks/actions/use-fs251-actions';
import { userFilePageUrl } from '../../lib/core-server/client';
import { Funds } from '../tenderUpload/components/TenderAiOption';

const percent = (job: Fs251JobProgressResult) =>
  job.totalPages > 0 ? Math.round((job.pagesProcessed / job.totalPages) * 100) : 0;

/**
 * Jobs still in progress: queued and running ones, and failed ones until they are resumed or deleted, as on the
 * tender page.
 */
export function ProgressJobs({
  jobs,
  onResume,
  onDelete,
  resumingJobId,
  deletingJobId,
  disabled,
}: {
  jobs: readonly Fs251JobProgressResult[];
  onResume: (job: Fs251JobProgressResult) => void;
  onDelete: (job: Fs251JobProgressResult) => void;
  resumingJobId: string | undefined;
  deletingJobId: string | undefined;
  disabled: boolean;
}) {
  const { t } = useLingui();
  if (jobs.length === 0) return <Muted>{t`No FS251 files are being processed.`}</Muted>;
  return (
    <div className="flex flex-col gap-3">
      {jobs.map((job) => {
        const failed = job.status === 'failed';
        const busy = disabled || resumingJobId === job.jobId || deletingJobId === job.jobId;
        return (
          <div key={job.jobId} className="rounded-md border border-border bg-bg-subtle p-3">
            <div className="mb-2 flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <StatusPill status={job.status} />
                <span className={`truncate ${failed ? 'text-danger' : 'text-fg-muted'}`}>
                  {(failed && job.errorMessage) || job.currentPhase}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-fg-muted">
                <span className="whitespace-nowrap tabular-nums">{t`${job.pagesProcessed} / ${job.totalPages} pages`}</span>
                {failed && (
                  <>
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => onResume(job)}>
                      {resumingJobId === job.jobId ? t`Resuming…` : t`Resume`}
                    </button>
                    <button type="button" className={buttonClass} disabled={busy} onClick={() => onDelete(job)}>
                      {deletingJobId === job.jobId ? t`Deleting…` : t`Delete`}
                    </button>
                  </>
                )}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-pill bg-bg-active">
              {job.totalPages > 0 || failed ? (
                <div
                  className={`h-2 rounded-pill duration-normal ${failed ? 'bg-danger' : 'bg-accent'}`}
                  style={{ width: `${failed && !job.totalPages ? 100 : percent(job)}%` }}
                />
              ) : (
                <div className="h-2 w-1/3 animate-pulse rounded-pill bg-accent" />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** What happened to each uploaded file. */
export function UploadReceipts({ receipts }: { receipts: readonly Fs251UploadReceipt[] }) {
  const { t } = useLingui();
  const labels: Record<Fs251UploadAction, string> = {
    uploaded: t`Uploaded`,
    new_version: t`Uploaded as a new version`,
    duplicate: t`Already uploaded; read again`,
    duplicate_archived: t`Same as an earlier version; skipped`,
  };
  if (!receipts.length) return null;
  return (
    <ul className="mb-0 mt-4 flex flex-col gap-1 pl-5 text-sm text-fg-muted">
      {receipts.map((receipt) => (
        <li key={receipt.file.toHexString()}>
          {receipt.filename}: {labels[receipt.action]}
        </li>
      ))}
    </ul>
  );
}

/**
 * The paid vision option, laid out like the tender page's AI option: the tick box first, the model, funds and refresh
 * under a collapsed section. The model is a shared setting, so changing it applies to everyone's later jobs; a job
 * keeps the model it was submitted with.
 */
export function VisionOption({
  settings,
  checked,
  onCheckedChange,
  onModelChange,
  onRefreshBudget,
  refreshing,
  loading,
  disabled,
  error,
}: {
  settings: Fs251VisionSettingsResult | undefined;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  onModelChange: (model: string | null) => void;
  onRefreshBudget: () => void;
  refreshing: boolean;
  /** The settings are still being read; until then nothing is known about the key. */
  loading: boolean;
  disabled: boolean;
  error: unknown;
}) {
  const { t } = useLingui();
  const available = Boolean(settings?.configured && settings.model);
  const models = settings?.models ?? [];
  // Keep a chosen model listed even when the provider no longer offers it, so the select shows the setting.
  const options =
    settings?.model && !models.some((model) => model.id === settings.model)
      ? [{ id: settings.model, name: settings.model }, ...models]
      : models;
  return (
    <div className="mb-4 flex flex-col gap-2 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={checked && available}
          disabled={!available || disabled}
          onChange={(event) => onCheckedChange(event.target.checked)}
        />
        <span>
          {t`Use the vision model (paid)`}
          <span className="block text-xs text-fg-muted">
            {loading
              ? t`Reading the vision settings…`
              : !settings
                ? t`The vision settings could not be read. Local OCR runs instead.`
                : !settings.configured
                  ? t`Unavailable: no OpenRouter API key is configured on the server. Local OCR runs instead.`
                  : available
                    ? t`Reads serial, client and premises. Without it, only free local OCR runs.`
                    : t`Choose a vision model to enable it. Local OCR runs instead.`}
          </span>
        </span>
      </label>
      {settings?.configured && (
        // Open until a model is chosen: the tick box stays disabled without one.
        <details className="pl-6" open={settings.model ? undefined : true}>
          <summary className="cursor-pointer font-500">{t`FS251 vision model`}</summary>
          <div className="mt-2 flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="font-500">{t`Vision model`}</span>
              <select
                className={`${inputClass} w-auto max-w-full`}
                value={settings.model ?? ''}
                disabled={disabled}
                onChange={(event) => onModelChange(event.target.value || null)}
              >
                <option value="">{t`None`}</option>
                {options.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name}
                  </option>
                ))}
              </select>
              <span className="text-xs text-fg-muted">{t`Reads each page image; it must accept images.`}</span>
            </label>
            {settings.error && <span className="text-xs text-danger">{settings.error}</span>}
            <Funds budget={settings.budget} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={refreshing} onClick={onRefreshBudget}>
                {t`Refresh key budget`}
              </button>
            </div>
          </div>
        </details>
      )}
      <ApiErrorAlert error={error} />
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <span className="text-xs text-fg-muted">{label}</span>
      <span>{value || '—'}</span>
    </div>
  );
}

/**
 * The scanned serial number, client and address, editable after the scan while the record is undecided. A corrected
 * field shows the value the scan read.
 */
function ScannedFields({
  record,
  busy,
  onCorrect,
}: {
  record: Fs251RecordResult;
  busy: boolean;
  onCorrect: (fields: Omit<Fs251Correction, 'recordId'>) => void;
}) {
  const { t } = useLingui();
  const [serial, setSerial] = useState(record.serial ?? '');
  const [client, setClient] = useState(record.client);
  const [premises, setPremises] = useState(record.premises);
  const [company, setCompany] = useState(record.companyName ?? '');
  const decided =
    record.status === 'accepted_manual' || record.status === 'accepted_auto' || record.status === 'rejected';
  const locked = busy || decided || record.superseded;
  const changes = {
    ...(serial.trim() !== (record.serial ?? '') && { serial: serial.trim() || null }),
    ...(client.trim() !== record.client && { client: client.trim() }),
    ...(premises.trim() !== record.premises && { premises: premises.trim() }),
    ...(company.trim() !== (record.companyName ?? '') && { companyName: company.trim() || null }),
  };
  const changed = Object.keys(changes).length > 0;
  const scanned = (field: Fs251RecordResult['corrections'][number]['field']) => {
    const first = record.corrections.find((correction) => correction.field === field);
    return first && <span className="text-xs text-fg-muted">{t`Scanned: ${first.from || '—'}`}</span>;
  };
  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) onCorrect(changes);
      }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-fg-muted">{t`Serial number`}</span>
          <input
            className={inputClass}
            value={serial}
            inputMode="numeric"
            disabled={locked}
            onChange={(event) => setSerial(event.target.value)}
          />
          {scanned('serial')}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-fg-muted">{t`Client name`}</span>
          <input
            className={inputClass}
            value={client}
            disabled={locked}
            onChange={(event) => setClient(event.target.value)}
          />
          {scanned('client')}
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-xs text-fg-muted">{t`Address`}</span>
        <textarea
          className={inputClass}
          rows={2}
          value={premises}
          disabled={locked}
          onChange={(event) => setPremises(event.target.value)}
        />
        {scanned('premises')}
      </label>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-fg-muted">{t`Company name`}</span>
          <input
            className={inputClass}
            value={company}
            disabled={locked}
            onChange={(event) => setCompany(event.target.value)}
          />
          {scanned('companyName')}
        </label>
        <Detail label={t`Authorized signatory`} value={record.authorizedSignatory} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          className={buttonClass}
          disabled={locked || !changed || !client.trim() || !premises.trim()}
        >
          {t`Save corrections`}
        </button>
        {decided && <Muted>{t`Reopen the record to correct it.`}</Muted>}
        {!decided && changed && <Muted>{t`A changed address is matched again.`}</Muted>}
      </div>
    </form>
  );
}

/**
 * One record's review: correct its scanned fields, approve a candidate or another contractual location, reject the
 * match or reopen it, and choose the address when the lookup found several. Decisions do not wait for the location list
 * to be confirmed.
 * An approved record is filed under its contractual location, with its address as the site.
 */
export function RecordReviewDialog({
  record,
  locations,
  confirmed,
  busy,
  error,
  onDecide,
  onCorrect,
  onCorrectRows,
  onSelectGeography,
  onClose,
}: {
  record: Fs251RecordResult;
  locations: readonly ContractualLocation[];
  confirmed: boolean;
  busy: boolean;
  error: unknown;
  onDecide: (decision: Fs251Decision) => void;
  onCorrect: (correction: Fs251Correction) => void;
  /** Saves corrected Part 1–3 rows; settles when saved. */
  onCorrectRows: (correction: Fs251Correction) => Promise<unknown>;
  onSelectGeography: (evidenceId: string, candidateId: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [note, setNote] = useState('');
  const [other, setOther] = useState('');
  const [type, setType] = useState<LocationType | ''>(record.locationType ?? record.suggestedType ?? '');
  const [missing, setMissing] = useState<string>();
  const recordId = record._id.toHexString();
  const accepted = record.acceptedLocationId?.toHexString();
  const decide = (action: Fs251Decision['action'], contractualLocation?: string) =>
    onDecide({ recordId, action, contractualLocation, note: note.trim() });
  const approve = (contractualLocation: string) => {
    if (!contractualLocation) return setMissing(t`Choose the contractual location to approve.`);
    if (!type) return setMissing(t`Choose the sublocation type.`);
    setMissing(undefined);
    onDecide({ recordId, action: 'approve', contractualLocation, type, note: note.trim() });
  };
  const choices = record.geography.filter((evidence) => evidence.active && evidence.status === 'ambiguous');
  const blocked = busy;
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t`Review FS251 record`}
      description={`${record.fileName} · ${t`Page ${record.page}`}`}
      footer={
        <>
          <button type="button" className={buttonClass} disabled={blocked} onClick={() => decide('reject')}>
            {t`Reject match`}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={blocked || !record.decisions.length}
            onClick={() => decide('reopen')}
          >
            {t`Reopen`}
          </button>
          <button type="button" className={buttonClass} onClick={onClose}>
            {t`Close`}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={record.status} />
          <a
            href={userFilePageUrl(record.file.toHexString(), record.page)}
            target="_blank"
            rel="noopener"
            className="text-sm text-accent"
          >
            {t`Open page`}
          </a>
          {record.visionModel && <span className="text-xs text-fg-muted">{t`Read by ${record.visionModel}`}</span>}
        </div>
        <ScannedFields
          key={`${record.serial}|${record.client}|${record.premises}|${record.companyName}|${record.status}`}
          record={record}
          busy={busy}
          onCorrect={(fields) => onCorrect({ recordId, ...fields })}
        />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Detail label={t`Date`} value={record.date} />
          <Detail label={t`Geographic address`} value={record.geoAddress} />
        </div>
        <div className="rounded-md border border-border bg-bg-subtle p-3 text-sm">
          <span className="block text-xs text-fg-muted">{t`Filed under`}</span>
          {record.location ? (
            <span>{t`${record.locationCode} · ${record.locationType ?? '—'} under ${record.locationContractualCode} · ${record.locationContractualName}`}</span>
          ) : (
            <span>{t`Approving files its address as a sublocation of the chosen contractual location.`}</span>
          )}
        </div>
        <InspectionItems
          key={recordId}
          certificate={record}
          busy={busy}
          onSave={(rows) => onCorrectRows({ recordId, ...rows })}
        />
        {record.warnings.length > 0 && (
          <ul className="m-0 flex flex-col gap-1 pl-5 text-sm text-warning">
            {record.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        {!confirmed && (
          <Muted>{t`Suggestions appear after the tender location list is confirmed; you can approve any contractual location now.`}</Muted>
        )}
        {record.decisionStale && <Muted>{t`The last decision was made before the list was confirmed again.`}</Muted>}

        {choices.map((evidence) => (
          <div key={evidence.id} className="flex flex-col gap-2">
            <span className="text-sm font-500">{t`Several addresses match “${evidence.sourceText}”. Choose one:`}</span>
            {evidence.candidates.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                className={`${buttonClass} text-left`}
                disabled={busy}
                onClick={() => onSelectGeography(evidence.id, candidate.id)}
              >
                {candidate.label}
                {candidate.chinese && <span className="block text-xs text-fg-muted">{candidate.chinese}</span>}
              </button>
            ))}
          </div>
        ))}

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-500">{t`Sublocation type`}</span>
          <select
            className={inputClass}
            value={type}
            disabled={blocked}
            onChange={(event) => {
              const chosen = LocationType.safeParse(event.target.value);
              setType(chosen.success ? chosen.data : '');
            }}
          >
            <option value="">{t`Choose…`}</option>
            {LocationType.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          {record.suggestedType && (
            <span className="text-xs text-fg-muted">{t`Suggested from the Part 1 codes: ${record.suggestedType}`}</span>
          )}
        </label>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-500">{t`Candidates`}</span>
          {!record.match?.candidates.length && <Muted>{t`No contractual location resembles this record.`}</Muted>}
          {record.match?.candidates.map((candidate) => {
            const id = candidate.contractualLocation.toHexString();
            return (
              <div
                key={id}
                className="flex items-start justify-between gap-3 rounded-md border border-border p-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-500">
                    {candidate.contractualCode} · {candidate.contractualName}
                  </span>
                  <span className="ml-2 text-xs tabular-nums text-fg-muted">{candidate.score.toFixed(2)}</span>
                  {candidate.reasons.map((reason) => (
                    <span key={reason} className="block text-xs text-fg-muted">
                      {reason}
                    </span>
                  ))}
                  {candidate.conflicts.map((conflict) => (
                    <span key={conflict} className="block text-xs text-warning">
                      ⚑ {conflict}
                    </span>
                  ))}
                </div>
                {accepted === id ? (
                  <span className="shrink-0 text-xs text-success">{t`Filed here`}</span>
                ) : (
                  <button
                    type="button"
                    className={`${buttonClass} shrink-0`}
                    disabled={blocked}
                    onClick={() => approve(id)}
                  >
                    {t`Approve`}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-500">{t`Another contractual location`}</span>
          <span className="flex gap-2">
            <select
              className={`${inputClass} min-w-0 flex-1`}
              value={other}
              disabled={blocked}
              onChange={(event) => setOther(event.target.value)}
            >
              <option value="">{t`Choose…`}</option>
              {locations.map((location) => (
                <option key={location._id.toHexString()} value={location._id.toHexString()}>
                  {location.contractualCode} · {location.contractualName}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`${buttonClass} shrink-0`}
              disabled={blocked}
              onClick={() => approve(other)}
            >
              {t`Approve`}
            </button>
          </span>
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-500">{t`Note`}</span>
          <textarea
            className={inputClass}
            rows={2}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {missing && <p className="m-0 text-sm text-danger">{missing}</p>}
        <ApiErrorAlert error={error} />
      </div>
    </Dialog>
  );
}
