import { createFileRoute } from '@tanstack/react-router';

import { LocationPage } from '../app/location/LocationPage';

export const Route = createFileRoute('/contracts/$contractId/locations/')({
  component: LocationRoute,
});

function LocationRoute() {
  const { contractId } = Route.useParams();
  return <LocationPage key={contractId} contractId={contractId} />;
}
