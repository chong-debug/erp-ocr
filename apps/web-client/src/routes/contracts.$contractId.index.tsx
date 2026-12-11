import { createFileRoute, redirect } from '@tanstack/react-router';

// Like the dashboard, a contract opens on its location overview.
export const Route = createFileRoute('/contracts/$contractId/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/contracts/$contractId/locations', params, replace: true });
  },
});
