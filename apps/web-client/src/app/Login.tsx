import { useLingui } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { ApiErrorMessage } from '../components/ApiErrorMessage';
import { authClient, setSession } from '../lib/auth/client';
import { unwrap } from '../lib/core-server/client';

/** Username and password sign-in against auth-server, after the dashboard's `Login` page. */
export function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inputClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-md text-fg';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    unwrap(authClient.auth.actions.localLogin({ username: username.trim(), password }))
      .then(async (res) => {
        setSession(res);
        // Results fetched while signed out, or as another user, must not be shown.
        queryClient.clear();
        onSignedIn();
      })
      .catch((reason: unknown) => {
        setError(reason);
        setLoading(false);
      });
  };

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="flex w-full max-w-sm flex-col gap-4 rounded-lg border border-border bg-surface p-6 shadow-sm"
      >
        <h1 className="m-0 text-xl font-600">{t`Sign in`}</h1>
        <label className="flex flex-col gap-1 text-sm">
          {t`Username`}
          <input
            className={inputClass}
            autoComplete="username"
            required
            maxLength={100}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t`Password`}
          <input
            className={inputClass}
            type="password"
            autoComplete="current-password"
            required
            maxLength={64}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error ? (
          <div role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            <ApiErrorMessage error={error} />
          </div>
        ) : null}
        <button
          type="submit"
          disabled={loading}
          className="rounded-md border-0 bg-accent px-4 py-2 text-md font-500 text-fg-on-accent cursor-pointer hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? t`Signing in…` : t`Sign in`}
        </button>
      </form>
    </div>
  );
}
