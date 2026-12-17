import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { Fs251ManagementPage } from '../app/fs251Upload/Fs251ManagementPage';

const Fs251Search = z.object({ tab: z.enum(['done']).optional().catch(undefined) });

export const Route = createFileRoute('/contracts/$contractId/fs251')({
  validateSearch: Fs251Search,
  component: Fs251Route,
});

function Fs251Route() {
  const { contractId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <Fs251ManagementPage
      key={contractId}
      contractId={contractId}
      tab={tab ?? 'upload'}
      onTabChange={(next) => void navigate({ search: next === 'done' ? { tab: 'done' } : {}, replace: true })}
    />
  );
}
