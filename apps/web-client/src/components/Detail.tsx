import { useLingui } from '@lingui/react/macro';
import { Fragment, type ReactNode } from 'react';

import { isNotFound } from '../api/errors';
import { ApiErrorAlert } from './ApiErrorAlert';
import { buttonClass } from './buttonStyles';
import { Muted } from './Section';

/**
 * What a detail page shows instead of its record: loading, or that the record was not found (an unknown or malformed
 * ID), or the request's error with a retry.
 */
export function DetailStatus({
  loading,
  error,
  notFound,
  onBack,
  onRetry,
}: {
  loading: boolean;
  error: unknown;
  notFound: string;
  onBack: () => void;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  if (error && !isNotFound(error)) {
    return (
      <div className="rounded-lg border border-border bg-surface p-4 shadow-sm">
        <ApiErrorAlert error={error} />
        <button type="button" className={`${buttonClass} mt-3`} onClick={onRetry}>
          {t`Try again`}
        </button>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center shadow-sm">
        <Muted>{t`Loading…`}</Muted>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-surface p-8 text-center shadow-sm">
      <span className="i-tabler-map-pin-off block text-3xl text-fg-subtle" aria-hidden />
      <p className="m-0 font-600">{notFound}</p>
      <button type="button" className={buttonClass} onClick={onBack}>
        {t`Back`}
      </button>
    </div>
  );
}

/** The dashboard's detail-page header: an icon, the record's name and smaller lines beneath it. */
export function DetailHeader({ title, aside, lines }: { title: string; aside?: string | null; lines: ReactNode[] }) {
  return (
    <div className="flex items-center gap-3">
      <span className="i-tabler-map-pin block flex-none text-2xl text-fg-muted" aria-hidden />
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 text-2xl font-600">{title}</h2>
          {aside && <span className="text-sm text-fg-muted">{aside}</span>}
        </div>
        {lines.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-fg-muted">
            {lines.map((line, index) => (
              <Fragment key={index}>{line}</Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export interface DetailTab<TTab extends string> {
  id: TTab;
  label: string;
  icon?: string;
}

/**
 * The dashboard's `HierarchicalTabsList`: the primary tab, a divider, then secondary tabs with icons. The record's
 * header sits above the tabs in the same card.
 */
export function DetailTabs<TTab extends string>({
  header,
  primary,
  secondary = [],
  tab,
  onTabChange,
  children,
}: {
  header: ReactNode;
  primary: DetailTab<TTab>;
  secondary?: readonly DetailTab<TTab>[];
  tab: TTab;
  onTabChange: (tab: TTab) => void;
  children: ReactNode;
}) {
  const button = (item: DetailTab<TTab>, size: string) => (
    <button
      key={item.id}
      type="button"
      role="tab"
      aria-selected={tab === item.id}
      onClick={() => onTabChange(item.id)}
      className={`flex flex-none cursor-pointer items-center gap-1.5 border-0 border-b-2 bg-transparent px-3 py-2 ${size} ${
        tab === item.id ? 'border-accent text-accent' : 'border-transparent text-fg-muted hover:text-fg'
      }`}
    >
      {item.icon && <span className={`${item.icon} block`} aria-hidden />}
      {item.label}
    </button>
  );
  return (
    <div className="rounded-lg border border-border bg-surface shadow-sm">
      <div className="p-4">{header}</div>
      <div role="tablist" className="flex items-center overflow-x-auto border-b border-border px-4">
        {button(primary, 'text-base font-600')}
        {secondary.length > 0 && <div className="mx-2 h-6 w-px flex-none bg-border" />}
        {secondary.map((item) => button(item, 'text-sm font-500'))}
      </div>
      <div role="tabpanel" className="p-4">
        {children}
      </div>
    </div>
  );
}

/** The dashboard's `InfoCard`: a bordered card with an icon and title over its content. */
export function InfoCard({
  title,
  icon,
  iconColor = 'text-accent',
  actions,
  children,
}: {
  title: string;
  icon?: string;
  iconColor?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-surface shadow-sm">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <div className="flex items-center gap-2">
          {icon && <span className={`${icon} block ${iconColor}`} aria-hidden />}
          <h3 className="m-0 text-base font-600">{title}</h3>
        </div>
        {actions}
      </div>
      <div className="px-4 pb-4">{children}</div>
    </section>
  );
}

const GRID_COLUMNS = { 1: 'grid-cols-1', 2: 'grid-cols-1 sm:grid-cols-2', 3: 'grid-cols-1 sm:grid-cols-3' } as const;

/** The dashboard's `InfoGrid`: label and value pairs in one to three columns. */
export function InfoGrid({ columns = 2, children }: { columns?: keyof typeof GRID_COLUMNS; children: ReactNode }) {
  return <div className={`grid gap-x-6 gap-y-3 ${GRID_COLUMNS[columns]}`}>{children}</div>;
}

/** The dashboard's `InfoItem`: a muted label over its value, `-` when there is none. */
export function InfoItem({ label, value }: { label?: string; value?: ReactNode }) {
  const empty = value === null || value === undefined || (typeof value === 'string' && !value.trim());
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {label && <span className="text-sm text-fg-muted">{label}</span>}
      <span className="whitespace-pre-wrap break-words text-md">{empty ? '-' : value}</span>
    </div>
  );
}

/** A date as the dashboard's detail pages show it: dd/MM/yyyy. */
export function formatDay(date: Date | null | undefined) {
  if (!date) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** A time as the dashboard's detail pages show it: dd/MM/yyyy HH:mm. */
export function formatDayTime(date: Date | null | undefined) {
  if (!date) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${formatDay(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
