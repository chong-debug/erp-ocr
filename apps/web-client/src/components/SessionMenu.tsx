import { meContract } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useAtomValue } from 'jotai';
import { useEffect } from 'react';

import { apiClient } from '../api/client';
import { logout, tokenAtom } from '../lib/auth/client';
import { unwrap } from '../lib/core-server/client';

const meApi = apiClient(meContract);
const linkClass =
  'whitespace-nowrap rounded-md border-0 bg-transparent px-3 py-1.5 text-md text-fg-muted no-underline cursor-pointer hover:bg-bg-hover hover:text-fg';

/** Signed-in user and sign-out; sends the user to sign in when the session ends on a protected page. */
export function SessionMenu() {
  const { t } = useLingui();
  const token = useAtomValue(tokenAtom);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useRouterState({ select: (state) => state.location });
  const me = useQuery({
    queryKey: ['me', token?.accessToken],
    queryFn: () => unwrap(meApi.actions.me()),
    enabled: !!token,
  });
  const protectedPage = location.pathname.startsWith('/ocr');

  useEffect(() => {
    if (!token && protectedPage) void navigate({ to: '/login', search: { redirect: location.href }, replace: true });
  }, [token, protectedPage, location.href, navigate]);

  if (!token) {
    return location.pathname === '/login' ? null : (
      <Link to="/login" search={{ redirect: location.href }} className={linkClass}>
        {t({ message: 'Sign in', context: 'navigation' })}
      </Link>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="hidden truncate text-sm text-fg-muted md:inline">{me.data?.name}</span>
      <button
        type="button"
        className={linkClass}
        onClick={() =>
          void logout()
            .catch(() => undefined)
            .then(() => queryClient.clear())
        }
      >
        {t`Sign out`}
      </button>
    </div>
  );
}
