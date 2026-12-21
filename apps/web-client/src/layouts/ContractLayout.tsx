import { useLingui } from '@lingui/react/macro';
import { Link, Outlet } from '@tanstack/react-router';
import { ObjectId } from 'bson';

import { ApiErrorAlert } from '../components/ApiErrorAlert';
import { Muted } from '../components/Section';
import { useServiceContract } from '../hooks/fetch/use-service-contracts';

const linkClass =
  'block whitespace-nowrap rounded-md px-3 py-1.5 text-md text-fg-muted no-underline hover:bg-bg-hover hover:text-fg';
const activeLinkClass = 'bg-bg-active text-fg';

/** A contract's pages with the dashboard's contract sidebar: locations, documents, then document management. */
export function ContractLayout({ contractId }: { contractId: string }) {
  const { t } = useLingui();
  const { serviceContract, loading, error } = useServiceContract(contractId);
  const groups = [
    {
      title: t({ message: 'Locations', context: 'navigation' }),
      links: [
        { to: '/contracts/$contractId/locations', label: t({ message: 'Overview', context: 'navigation' }) },
        {
          to: '/contracts/$contractId/contractual-locations',
          label: t({ message: 'Contractual locations', context: 'navigation' }),
        },
      ],
    },
    {
      title: t({ message: 'Documents', context: 'navigation' }),
      links: [{ to: '/contracts/$contractId/documents/fs251', label: t({ message: 'FS251', context: 'navigation' }) }],
    },
    {
      title: t({ message: 'Document management', context: 'navigation' }),
      links: [
        { to: '/contracts/$contractId/tender', label: t({ message: 'Tender upload', context: 'navigation' }) },
        { to: '/contracts/$contractId/fs251', label: t({ message: 'FS251 upload', context: 'navigation' }) },
      ],
    },
  ] as const;

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <aside className="flex-none border-b border-border bg-chrome p-3 md:w-56 md:overflow-y-auto md:border-b-0 md:border-r">
        <Link to="/contracts" className={`${linkClass} mb-2`}>
          ← {t({ message: 'All contracts', context: 'navigation' })}
        </Link>
        <div className="mb-3 px-3">
          <div className="text-xs text-fg-muted">{t({ message: 'Contract', context: 'navigation' })}</div>
          <div className="truncate font-600" title={serviceContract?.name ?? undefined}>
            {serviceContract?.jobNumber ?? '…'}
          </div>
          {serviceContract && <div className="truncate text-sm text-fg-muted">{serviceContract.name}</div>}
        </div>
        <nav className="flex gap-4 overflow-x-auto md:flex-col md:gap-3">
          {groups.map((group) => (
            <div key={group.title}>
              <div className="px-3 pb-1 text-xs font-500 uppercase tracking-wide text-fg-subtle">{group.title}</div>
              <div className="flex gap-1 md:flex-col">
                {group.links.map((link) => (
                  <Link
                    key={link.to}
                    to={link.to}
                    params={{ contractId }}
                    className={linkClass}
                    activeProps={{ className: activeLinkClass }}
                  >
                    {link.label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </nav>
      </aside>
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {!ObjectId.isValid(contractId) ? (
          <div className="p-6">
            <Muted>{t`This contract was not found.`}</Muted>
          </div>
        ) : loading ? (
          <div className="p-6">
            <Muted>{t`Loading contract…`}</Muted>
          </div>
        ) : error || !serviceContract ? (
          <div className="p-6">
            <ApiErrorAlert error={error} />
          </div>
        ) : (
          <Outlet />
        )}
      </div>
    </div>
  );
}
