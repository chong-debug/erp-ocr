import { createFileRoute } from '@tanstack/react-router';

import { LocationDetailPage } from '../app/locationDetail/LocationDetailPage';

export const Route = createFileRoute('/contracts/$contractId/locations/$locationId')({
  component: LocationDetailRoute,
});

function LocationDetailRoute() {
  const { contractId, locationId } = Route.useParams();
  return (
    <LocationDetailPage
      key={locationId}
      locationId={locationId}
      fallback={{ to: '/contracts/$contractId/locations', params: { contractId } }}
    />
  );
}
