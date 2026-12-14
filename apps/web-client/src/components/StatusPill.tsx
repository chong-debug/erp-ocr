import { useLingui } from '@lingui/react/macro';

/** Labels for job, extraction and match states. */
export function useStatusLabel() {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    queued: t`Queued`,
    starting: t`Starting`,
    running: t({ message: 'Processing', context: 'job status' }),
    processing: t({ message: 'Processing', context: 'job status' }),
    completed: t`Completed`,
    complete: t`Completed`,
    done: t`Completed`,
    failed: t`Failed`,
    interrupted: t`Interrupted`,
    skipped: t`Skipped`,
    review_required: t`Ready for review`,
    incomplete: t`Incomplete`,
    action_required: t`Action required`,
    accepted_auto: t`Matched`,
    awaiting_review: t`Awaiting review`,
    unmatched: t`Unmatched`,
    accepted_manual: t`Approved`,
    rejected: t`Rejected`,
    superseded: t`Replaced`,
    awaiting_contract_confirmation: t`Awaiting list confirmation`,
    confirmed: t`Confirmed`,
    not_confirmed: t`Not confirmed`,
    in_use: t`In use`,
  };
  return (status: string) => labels[status] ?? status;
}

export function StatusPill({ status }: { status: string }) {
  const label = useStatusLabel();
  const tone =
    status === 'failed' || status === 'incomplete' || status === 'unmatched' || status === 'rejected'
      ? 'bg-danger-soft text-danger'
      : status === 'completed' ||
          status === 'complete' ||
          status === 'done' ||
          status === 'review_required' ||
          status === 'accepted_auto' ||
          status === 'accepted_manual' ||
          status === 'confirmed' ||
          status === 'in_use'
        ? 'bg-success-soft text-success'
        : status === 'interrupted' ||
            status === 'action_required' ||
            status === 'awaiting_review' ||
            status === 'awaiting_contract_confirmation' ||
            status === 'not_confirmed'
          ? 'bg-warning-soft text-warning'
          : 'bg-blue-soft text-blue';
  return (
    <span className={`whitespace-nowrap rounded-pill px-2.5 py-0.5 text-xs font-500 ${tone}`}>{label(status)}</span>
  );
}
