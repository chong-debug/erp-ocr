import { useLingui } from '@lingui/react/macro';
import { Link, Outlet } from '@tanstack/react-router';

import { AppToaster } from '../components/AppToaster';
import { LangPill } from '../components/LangPill';
import { SessionMenu } from '../components/SessionMenu';
import { ThemeToggle } from '../components/ThemeToggle';

/** Shared application frame for the API status page. */
export function AppLayout() {
  const { t } = useLingui();

  return (
    <div className="h-full flex flex-col bg-bg text-fg font-sans">
      <header className="h-[56px] flex-none flex items-center gap-3 px-4 md:px-6 border-b border-border bg-chrome">
        {/* The app name yields to the navigation on narrow screens. */}
        <div className="hidden min-w-0 sm:block">
          <div className="text-md font-600 leading-tight truncate">{t`Monorepo Template`}</div>
          <div className="text-xs text-fg-muted leading-tight">{t`API service status`}</div>
        </div>
        <nav className="flex min-w-0 items-center gap-1 sm:pl-2">
          {[
            { to: '/', label: t`System`, exact: true },
            { to: '/contracts', label: t({ message: 'Contracts', context: 'navigation' }), exact: false },
          ].map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.exact, includeSearch: false }}
              className="whitespace-nowrap rounded-md px-3 py-1.5 text-md text-fg-muted no-underline hover:bg-bg-hover hover:text-fg"
              activeProps={{ className: 'bg-bg-active text-fg' }}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex-1" />
        <SessionMenu />
        <LangPill />
        <ThemeToggle />
      </header>
      <main className="flex-1 min-h-0 overflow-auto">
        <Outlet />
      </main>
      <AppToaster />
    </div>
  );
}
