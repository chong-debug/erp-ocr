import { createFileRoute } from '@tanstack/react-router';

import { ContractLocationPage } from '../app/contractLocation/ContractLocationPage';

export const Route = createFileRoute('/contracts/$contractId/contractual-locations/')({
  component: ContractLocationRoute,
});

function ContractLocationRoute() {
  const { contractId } = Route.useParams();
  return <ContractLocationPage key={contractId} contractId={contractId} />;
}
