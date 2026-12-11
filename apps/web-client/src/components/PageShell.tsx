import type { ReactNode } from 'react';

/** A page title, its description and actions, then the page body; the dashboard's `PageShell`. */
export function PageShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 text-2xl font-600 tracking-tight">{title}</h1>
          {description && <p className="mb-0 mt-1 text-md text-fg-muted">{description}</p>}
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
