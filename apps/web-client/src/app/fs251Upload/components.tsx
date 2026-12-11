import { useLingui } from '@lingui/react/macro';

import { buttonClass } from '../../components/buttonStyles';
import { Muted } from '../../components/Section';
import { StatusPill } from '../../components/StatusPill';
import type { OcrJob } from '../../lib/ocr-poc/client';

/** PoC job states that are still running. */
export const ACTIVE_STATUSES = new Set(['queued', 'starting', 'running']);

/** PoC job states that stop until someone resumes the job. */
export const STOPPED_STATUSES = new Set(['failed', 'interrupted']);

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

/**
 * Jobs still in progress: running ones, and failed or interrupted ones until they are resumed, as the tender page
 * lists them. The PoC reports progress as text, not a percentage. Vision jobs cannot be resumed.
 */
export function ProgressJobs({
  jobs,
  onResume,
  resumingJobId,
  disabled,
}: {
  jobs: readonly OcrJob[];
  onResume: (job: OcrJob) => void;
  resumingJobId: string | undefined;
  disabled: boolean;
}) {
  const { t } = useLingui();
  if (jobs.length === 0) return <Muted>{t`No FS251 files are being processed.`}</Muted>;
  return (
    <div className="flex flex-col gap-3">
      {jobs.map((job) => {
        const stopped = STOPPED_STATUSES.has(job.status);
        return (
          <div key={job.id} className="rounded-md border border-border bg-bg-subtle p-3">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className={`min-w-0 truncate ${job.error ? 'text-danger' : 'text-fg-muted'}`}>
                {job.error || job.progress || job.kind}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <StatusPill status={job.status} />
                {stopped && job.kind !== 'vision' && (
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={disabled || resumingJobId === job.id}
                    onClick={() => onResume(job)}
                  >
                    {resumingJobId === job.id ? t`Resuming…` : t`Resume`}
                  </button>
                )}
              </div>
            </div>
            {!stopped && (
              <div className="mt-2 h-2 w-full overflow-hidden rounded-pill bg-bg-active">
                <div className="h-2 w-1/3 animate-pulse rounded-pill bg-accent" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
