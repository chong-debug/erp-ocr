import { createFileRoute } from '@tanstack/react-router';

import { Fs251ManagementPage } from '../app/fs251Upload/Fs251ManagementPage';

export const Route = createFileRoute('/contracts/$contractId/fs251')({
  component: Fs251Route,
});

function Fs251Route() {
  const { contractId } = Route.useParams();
  return <Fs251ManagementPage key={contractId} contractId={contractId} />;
}
