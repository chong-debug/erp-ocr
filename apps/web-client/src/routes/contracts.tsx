import { createFileRoute, redirect } from '@tanstack/react-router';

import { ensureAccessToken } from '../lib/auth/client';

export const Route = createFileRoute('/contracts')({
  // Contract data needs a signed-in user; a page load first renews the session from the refresh cookie.
  beforeLoad: async ({ location }) => {
    if (!(await ensureAccessToken())) throw redirect({ to: '/login', search: { redirect: location.href } });
  },
});
