import { useLingui } from '@lingui/react/macro';
import type { ReactNode } from 'react';

import type { OcrJob } from '../../api/ocrPoc';
import { useLocale } from '../../i18n';

export const buttonClass =
  'rounded-md border border-border bg-surface px-3 py-1.5 text-md text-fg cursor-pointer hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-50';
export const primaryButtonClass =
  'w-full rounded-md border-0 bg-accent px-6 py-3 text-md font-500 text-fg-on-accent cursor-pointer hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-bg-active disabled:text-fg-disabled';

export const ACTIVE_STATUSES = new Set(['queued', 'starting', 'running']);

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-border pb-6 mb-6 last:mb-0 last:border-b-0 last:pb-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-base font-600">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  const { t } = useLingui();
  if (!error) return null;
  return (
    <p role="alert" className="m-0 mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
      {error instanceof Error ? error.message : t`The request failed.`}
    </p>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <p className="m-0 text-sm text-fg-muted">{children}</p>;
}

export function useFormatDate() {
  const locale = useLocale();
  return (value: string | null | undefined) =>
    value ? new Date(value).toLocaleString(locale === 'zh' ? 'zh-HK' : 'en-GB') : '—';
}

export function useStatusLabel() {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    queued: t`Queued`,
    starting: t`Starting`,
    running: t({ message: 'Processing', context: 'job status' }),
    completed: t`Completed`,
    failed: t`Failed`,
    interrupted: t`Interrupted`,
    skipped: t`Skipped`,
    review_required: t`Ready for review`,
    incomplete: t`Incomplete`,
    action_required: t`Action required`,
    accepted_auto: t`Matched`,
    awaiting_review: t`Awaiting review`,
    unmatched: t`Unmatched`,
  };
  return (status: string) => labels[status] ?? status;
}

export function StatusPill({ status }: { status: string }) {
  const label = useStatusLabel();
  const tone =
    status === 'failed' || status === 'incomplete' || status === 'unmatched'
      ? 'bg-danger-soft text-danger'
      : status === 'completed' || status === 'review_required' || status === 'accepted_auto'
        ? 'bg-success-soft text-success'
        : status === 'interrupted' || status === 'action_required' || status === 'awaiting_review'
          ? 'bg-warning-soft text-warning'
          : 'bg-blue-soft text-blue';
  return (
    <span className={`whitespace-nowrap rounded-pill px-2.5 py-0.5 text-xs font-500 ${tone}`}>{label(status)}</span>
  );
}

/** Selected-file picker matching the dashboard upload panels. */
export function FilePicker({
  id,
  label,
  accept,
  multiple,
  files,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  accept: string;
  multiple?: boolean;
  files: File[];
  disabled?: boolean;
  onChange: (files: File[]) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-2 block text-sm font-500">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => onChange(Array.from(event.target.files ?? []))}
        className="block w-full text-sm text-fg-muted file:mr-4 file:rounded-md file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-sm file:font-500 file:text-accent file:cursor-pointer disabled:opacity-50"
      />
      {files.length > 0 && (
        <div className="mt-3 rounded-md border border-border bg-bg-subtle p-3">
          <p className="m-0 text-sm font-500">{t`${files.length} file(s) selected`}</p>
          <ul className="mb-0 ml-4 mt-1 list-disc pl-2">
            {files.map((file) => (
              <li key={`${file.name}-${file.size}`} className="text-xs text-fg-muted">
                {file.name} ({(file.size / 1024).toFixed(1)} KB)
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Jobs that are queued or running for this contract; the PoC reports progress as text, not a percentage. */
export function ActiveJobs({ jobs, emptyText }: { jobs: OcrJob[]; emptyText: string }) {
  const { t } = useLingui();
  return (
    <Section title={t`Processing`}>
      {jobs.length === 0 ? (
        <Muted>{emptyText}</Muted>
      ) : (
        <div className="flex flex-col gap-3">
          {jobs.map((job) => (
            <div key={job.id} className="rounded-md border border-border bg-bg-subtle p-3">
              <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-fg-muted">{job.progress || job.kind}</span>
                <StatusPill status={job.status} />
              </div>
              <div className="h-2 w-full overflow-hidden rounded-pill bg-bg-active">
                <div className="h-2 w-1/3 animate-pulse rounded-pill bg-accent" />
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string }) {
  return (
    <div className="max-h-96 overflow-auto rounded-md border border-border">
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-bg-subtle">
          <tr>
            {head.map((label) => (
              <th key={label} className="border-b border-border px-3 py-2 text-left text-xs font-500 text-fg-muted">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {children}
          {empty && (
            <tr>
              <td colSpan={head.length} className="px-3 py-6 text-center text-fg-muted">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export const cellClass = 'border-b border-border px-3 py-2 align-top';

/** Finished jobs, newest first, with resume for failed or interrupted work. */
export function JobHistory({
  jobs,
  onResume,
  resumingId,
  disabled,
  error,
}: {
  jobs: OcrJob[];
  onResume: (job: OcrJob) => void;
  resumingId: string | null;
  disabled: boolean;
  error: unknown;
}) {
  const { t } = useLingui();
  const formatDate = useFormatDate();
  return (
    <Section title={t`Finished jobs`}>
      <Table
        head={[t`Created`, t`Status`, t`Details`, t`Actions`]}
        empty={jobs.length === 0 ? t`No finished jobs yet.` : undefined}
      >
        {jobs.map((job) => (
          <tr key={job.id}>
            <td className={`${cellClass} whitespace-nowrap text-fg-muted`}>{formatDate(job.created_at)}</td>
            <td className={cellClass}>
              <StatusPill status={job.status} />
            </td>
            <td className={`${cellClass} ${job.error ? 'text-danger' : ''}`}>{job.error || job.progress || '—'}</td>
            <td className={cellClass}>
              {(job.status === 'failed' || job.status === 'interrupted') && job.kind !== 'vision' && (
                <button
                  type="button"
                  className={buttonClass}
                  disabled={disabled || resumingId === job.id}
                  onClick={() => onResume(job)}
                >
                  {resumingId === job.id ? t`Resuming…` : t`Resume`}
                </button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <ErrorText error={error} />
    </Section>
  );
}
