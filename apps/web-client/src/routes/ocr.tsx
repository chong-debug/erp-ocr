import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';

import { OcrPage } from '../app/ocr/OcrPage';
import { ensureAccessToken } from '../lib/auth/client';

const OcrSearch = z.object({
  contract: z.string().min(1).optional().catch(undefined),
  tab: z.enum(['tender', 'fs251']).optional().catch(undefined),
});

export const Route = createFileRoute('/ocr')({
  validateSearch: OcrSearch,
  // Contract data needs a signed-in user; a page load first renews the session from the refresh cookie.
  beforeLoad: async ({ location }) => {
    if (!(await ensureAccessToken())) throw redirect({ to: '/login', search: { redirect: location.href } });
  },
  component: OcrRoute,
});

function OcrRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <OcrPage
      contractId={search.contract}
      tab={search.tab ?? 'tender'}
      onNavigate={(next) => void navigate({ search: next, replace: true })}
    />
  );
}
