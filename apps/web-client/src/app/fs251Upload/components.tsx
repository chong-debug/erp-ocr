import { useLingui } from '@lingui/react/macro';
import type { ReactNode } from 'react';

import { buttonClass } from '../../components/buttonStyles';
import { Muted, Section } from '../../components/Section';
import { StatusPill } from '../../components/StatusPill';
import { useFormatDate } from '../../hooks/use-format-date';
import type { OcrJob } from '../../lib/ocr-poc/queries';

/** PoC job states that are still running. */
export const ACTIVE_STATUSES = new Set(['queued', 'starting', 'running']);

/** An OCR PoC failure; PoC errors are plain messages, not core API errors. */
export function ErrorText({ error }: { error: unknown }) {
  const { t } = useLingui();
  if (!error) return null;
  return (
    <p role="alert" className="m-0 mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
      {error instanceof Error ? error.message : t`The request failed.`}
    </p>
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
