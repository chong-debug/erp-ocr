import { ClientRequestException } from '@jig-software/trest-client';
import { useLingui } from '@lingui/react/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { healthQuery, readinessQuery } from '../api/system';
import { ApiErrorMessage } from '../components/ApiErrorMessage';
import { useLocale } from '../i18n';
import { notifyMutationError } from '../notifications/apiErrors';

type State = 'checking' | 'healthy' | 'degraded' | 'unavailable';

function StatusCard({ title, state, detail }: { title: string; state: State; detail: ReactNode }) {
  const { t } = useLingui();
  const labels: Record<State, string> = {
    checking: t`Checking`,
    healthy: t`Healthy`,
    degraded: t`Degraded`,
    unavailable: t`Unavailable`,
  };
  const colors = {
    checking: 'bg-bg-subtle text-fg-muted',
    healthy: 'bg-success-soft text-success',
    degraded: 'bg-warning-soft text-warning',
    unavailable: 'bg-danger-soft text-danger',
  } satisfies Record<State, string>;

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 text-lg font-600">{title}</h2>
        <span className={`rounded-pill px-3 py-1 text-sm font-500 ${colors[state]}`}>{labels[state]}</span>
      </div>
      <div className="m-0 text-md text-fg-muted">{detail}</div>
    </section>
  );
}

export function SystemPage() {
  const { t } = useLingui();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const health = useQuery(healthQuery());
  const readiness = useQuery(readinessQuery());

  const healthState: State = health.isPending ? 'checking' : health.isError ? 'unavailable' : 'healthy';
  const readinessState: State = readiness.isPending
    ? 'checking'
    : readiness.isError
      ? 'unavailable'
      : readiness.data.status === 'ok'
        ? 'healthy'
        : 'degraded';
  const updatedAt = health.data?.timestamp.toLocaleString(locale === 'zh' ? 'zh-HK' : 'en-GB');

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-2xl font-600 tracking-tight">{t`Service health`}</h1>
          <p className="mb-0 mt-2 text-md text-fg-muted">{t`Live status from the template API.`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void queryClient.invalidateQueries({ queryKey: ['system'] })}
            className="rounded-md border border-border bg-surface px-4 py-2 text-md text-fg cursor-pointer hover:bg-bg-hover"
          >
            {t`Refresh now`}
          </button>
          <button
            type="button"
            onClick={() => notifyMutationError(new ClientRequestException(new Error('Simulated network failure.')))}
            className="rounded-md border border-border bg-surface px-4 py-2 text-md text-fg cursor-pointer hover:bg-bg-hover"
          >
            {t`Show simulated error toast`}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <StatusCard
          title={t`Liveness`}
          state={healthState}
          detail={
            healthState === 'unavailable' ? (
              <ApiErrorMessage error={health.error} />
            ) : healthState === 'checking' ? (
              t`Requesting /api/v1/healthz…`
            ) : (
              t`The API process is responding.`
            )
          }
        />
        <StatusCard
          title={t`Readiness`}
          state={readinessState}
          detail={
            readinessState === 'unavailable' ? (
              <ApiErrorMessage error={readiness.error} />
            ) : readinessState === 'checking' ? (
              t`Checking API dependencies…`
            ) : readiness.data?.mongo === 'up' ? (
              t`MongoDB is connected and the API is ready.`
            ) : (
              t`MongoDB is unavailable; the API is not ready.`
            )
          }
        />
      </div>

      <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="m-0 text-lg font-600">{t`API details`}</h2>
        <dl className="mb-0 mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-fg-muted">{t`Version`}</dt>
            <dd className="mb-0 mt-1 font-mono text-md">{health.data?.version ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">{t`Commit`}</dt>
            <dd className="mb-0 mt-1 font-mono text-md">{health.data?.commit ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">{t`Last response`}</dt>
            <dd className="mb-0 mt-1 text-md">{updatedAt ?? '—'}</dd>
          </div>
        </dl>
        <p className="mb-0 mt-5 text-sm text-fg-muted">
          {t`Readiness refreshes every 10 seconds; liveness every 30 seconds.`}
        </p>
      </section>
    </div>
  );
}
