import { createFileRoute } from '@tanstack/react-router';

import { Fs251DocumentPage } from '../app/fs251Document/Fs251DocumentPage';

export const Route = createFileRoute('/contracts/$contractId/documents/fs251')({
  component: Fs251DocumentRoute,
});

function Fs251DocumentRoute() {
  const { contractId } = Route.useParams();
  return <Fs251DocumentPage key={contractId} contractId={contractId} />;
}
