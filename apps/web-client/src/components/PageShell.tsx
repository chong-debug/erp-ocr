import { useLingui } from '@lingui/react/macro';
import type { ReactNode } from 'react';

/**
 * A page title, its description and actions, then the page body; the dashboard's `PageShell`. With `onBack`, a back
 * button precedes the title, as on the dashboard's detail pages.
 */
export function PageShell({
  title,
  description,
  actions,
  onBack,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  onBack?: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {onBack && (
            <button
              type="button"
              className="mt-0.5 flex-none cursor-pointer rounded-md border-0 bg-transparent p-1 text-fg-muted hover:bg-bg-hover hover:text-fg"
              aria-label={t`Back`}
              title={t`Back`}
              onClick={onBack}
            >
              <span className="i-tabler-arrow-left block" aria-hidden />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="m-0 text-2xl font-600 tracking-tight">{title}</h1>
            {description && <p className="mb-0 mt-1 text-md text-fg-muted">{description}</p>}
          </div>
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}

/** The bordered card that holds a page's main content. */
export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-border bg-surface p-4 shadow-sm">{children}</div>;
}
