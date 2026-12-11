import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { Login } from '../app/Login';

/** Only same-site paths are followed after sign-in, never another origin. */
const safeRedirect = (target: string | undefined) =>
  target?.startsWith('/') && !target.startsWith('//') ? target : '/ocr';

export const Route = createFileRoute('/login')({
  validateSearch: z.object({ redirect: z.string().optional().catch(undefined) }),
  component: LoginRoute,
});

function LoginRoute() {
  const { redirect } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <Login onSignedIn={() => void navigate({ href: safeRedirect(redirect), replace: true })} />;
}
