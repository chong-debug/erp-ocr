import { createFileRoute } from '@tanstack/react-router';

import { ContractLocationDetailPage } from '../app/contractLocationDetail/ContractLocationDetailPage';

export const Route = createFileRoute('/contracts/$contractId/contractual-locations/group/$contractualLocationId')({
  component: ContractLocationDetailRoute,
});

function ContractLocationDetailRoute() {
  const { contractId, contractualLocationId } = Route.useParams();
  return (
    <ContractLocationDetailPage
      key={contractualLocationId}
      contractId={contractId}
      contractualLocationId={contractualLocationId}
    />
  );
}
