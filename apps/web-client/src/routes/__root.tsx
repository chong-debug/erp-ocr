import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext } from '@tanstack/react-router';

import { AppLayout } from '../layouts/AppLayout';

// The root keeps the shared application chrome around its file-based routes.
export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: AppLayout,
});
