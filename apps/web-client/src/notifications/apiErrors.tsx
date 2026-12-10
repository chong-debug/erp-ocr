import { useLingui } from '@lingui/react/macro';
import { toast } from 'sonner';

import { hasApiErrorFields } from '../api/errors';
import { ApiErrorMessage } from '../components/ApiErrorMessage';

function MutationErrorToast({ id, error }: { id: string | number; error: unknown }) {
  const { t } = useLingui();

  return (
    <div className="flex w-[min(28rem,calc(100vw-2rem))] items-start gap-3 rounded-md border border-danger bg-surface p-4 text-fg shadow-lg">
      <div className="flex-1">
        <ApiErrorMessage error={error} />
      </div>
      <button
        type="button"
        aria-label={t`Dismiss error`}
        onClick={() => toast.dismiss(id)}
        className="border-0 bg-transparent text-fg-muted cursor-pointer"
      >
        ×
      </button>
    </div>
  );
}

/** Mutation field errors belong beside their inputs; other mutation failures receive a global toast. */
export function notifyMutationError(error: unknown): boolean {
  if (hasApiErrorFields(error)) return false;

  toast.custom((id) => <MutationErrorToast id={id} error={error} />, {
    duration: 8000,
    unstyled: true,
    position: 'bottom-right',
  });
  return true;
}
