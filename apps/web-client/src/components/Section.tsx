import type { ReactNode } from 'react';

/** A titled block of a page, with optional actions beside the title. */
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

export function Muted({ children }: { children: ReactNode }) {
  return <p className="m-0 text-sm text-fg-muted">{children}</p>;
}
