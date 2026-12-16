import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { TenderManagementPage } from '../app/tenderUpload/TenderManagementPage';

const TenderSearch = z.object({ tab: z.enum(['done', 'templates']).optional().catch(undefined) });

export const Route = createFileRoute('/contracts/$contractId/tender')({
  validateSearch: TenderSearch,
  component: TenderRoute,
});

function TenderRoute() {
  const { contractId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <TenderManagementPage
      key={contractId}
      contractId={contractId}
      tab={tab ?? 'upload'}
      onTabChange={(next) => void navigate({ search: next === 'upload' ? {} : { tab: next }, replace: true })}
    />
  );
}
