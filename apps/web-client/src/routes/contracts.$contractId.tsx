import { createFileRoute } from '@tanstack/react-router';

import { ContractLayout } from '../layouts/ContractLayout';

export const Route = createFileRoute('/contracts/$contractId')({
  component: ContractRoute,
});

function ContractRoute() {
  const { contractId } = Route.useParams();
  return <ContractLayout contractId={contractId} />;
}
