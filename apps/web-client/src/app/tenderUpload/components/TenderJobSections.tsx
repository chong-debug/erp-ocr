import type { TenderJobProgressResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { toast } from 'sonner';

import { ApiErrorAlert } from '../../../components/ApiErrorAlert';
import { buttonClass } from '../../../components/buttonStyles';
import { useTenderActions } from '../../../hooks/actions/use-tender-actions';
import { useTenderJobPages } from '../../../hooks/fetch/use-tender-keywords';

/**
 * How a parsed job read each page section, after the SAIF OCR PoC's "Schema selection and next steps", and the PoC's
 * page review: discover pages with the current settings, adjust the selection and parse those pages again.
 */
export function TenderJobSections({ job }: { job: TenderJobProgressResult }) {
  const { t } = useLingui();
  const sections = job.result?.sections ?? [];
  const kinds = { table: t`table`, non_table: t`not a table`, uncertain: t`uncertain` };
  if (job.action === 'ai') return null;
  return (
    <details className="rounded-md border border-border p-3 text-sm">
      <summary className="cursor-pointer font-500">{t`Schema selection and pages (${sections.length} section(s))`}</summary>
      <div className="mt-2 flex flex-col gap-2">
        {job.result?.draftTemplates.length ? (
          <p className="m-0 text-fg-muted">
            {t`A model learned ${job.result.draftTemplates.length} new table layout(s). Those that read rows are used for this contract from now on, and their column headers were added to the Templates tab.`}
          </p>
        ) : null}
        {sections.map((section) => (
          <div key={`${section.page}:${section.section}`}>
            <p className="m-0">
              <strong>{t`Page ${section.page}, section ${section.section}`}</strong> · {kinds[section.kind]} ·{' '}
              {section.templateId
                ? `${section.templateId}@${section.templateVersion ?? ''}${section.draft ? t` (draft)` : ''}`
                : t`No selected template`}{' '}
              · {t`${section.rows} rows`}
            </p>
            {section.rankings.length > 0 && (
              <details className="pl-4">
                <summary className="cursor-pointer text-fg-muted">{t`Column schema scores`}</summary>
                {section.rankings.map((ranking) => (
                  <p key={ranking.templateId} className="m-0 text-xs text-fg-muted">
                    {ranking.templateId}: {ranking.score.toFixed(2)} · {ranking.reasons.join('; ')}
                  </p>
                ))}
              </details>
            )}
          </div>
        ))}
        <PagePicker job={job} />
      </div>
    </details>
  );
}

/** Keyword discovery with the current settings; the chosen pages are parsed again as a new free job. */
function PagePicker({ job }: { job: TenderJobProgressResult }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const { pages, loading, error } = useTenderJobPages(job.jobId, open);
  const actions = useTenderActions();
  const [chosen, setChosen] = useState<Set<number>>();
  const selected =
    chosen ?? new Set(pages?.pages.filter((p) => p.selected).map((p) => p.page) ?? job.result?.selectedPages);
  const [typed, setTyped] = useState('');
  const extra = typed
    .split(/[,\s]+/)
    .flatMap((part) => {
      const range = /^(\d+)(?:-(\d+))?$/.exec(part);
      if (!range) return [];
      const from = Number(range[1]);
      const to = Number(range[2] ?? range[1]);
      return Array.from({ length: Math.max(0, Math.min(to - from + 1, 80)) }, (_, i) => from + i);
    })
    .filter((n) => n >= 1 && n <= (pages?.indexedPages ?? 0));
  const all = [...new Set([...selected, ...extra])].sort((a, b) => a - b);

  if (!open) {
    return (
      <div>
        <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
          {t`Review schedule pages`}
        </button>
      </div>
    );
  }
  const toggle = (page: number) => {
    const next = new Set(selected);
    if (next.has(page)) next.delete(page);
    else next.add(page);
    setChosen(next);
  };
  const parse = () => {
    if (!all.length) return;
    actions.rerunJob(job.jobId, { action: 'parse', pages: all }).then(
      () => toast.success(t`Queued a new job on pages ${all.join(', ')}.`),
      () => undefined,
    );
  };
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-border pt-2">
      <p className="m-0 text-fg-muted">
        {t`Candidate pages found with the contract's current keywords. Adjust the selection, then parse those pages again.`}
      </p>
      {error && <ApiErrorAlert error={error} />}
      {loading && <p className="m-0 text-fg-muted">{t({ message: 'Loading…', context: 'tender' })}</p>}
      {pages && (
        <>
          <p className="m-0 text-fg-muted">
            {t`${pages.indexedPages} physical pages indexed · ${pages.lowTextPages.length} pages with insufficient native text.`}
          </p>
          {pages.lowTextPages.length > 0 && (
            <p className="m-0 text-warning">
              {t`Scanned pages may be missed by keyword discovery. Enter relevant physical pages below.`}
            </p>
          )}
          {pages.pages.map((page) => (
            <label key={page.page} className="flex items-start gap-2">
              <input type="checkbox" checked={selected.has(page.page)} onChange={() => toggle(page.page)} />
              <span>
                {t`Page ${page.page}`}
                <span className="block text-xs text-fg-muted">
                  {page.reason} · {page.matchedKeywords.join(', ')}
                </span>
              </span>
            </label>
          ))}
          {!pages.pages.length && (
            <p className="m-0 text-warning">{t`No keyword matches. Enter physical pages below.`}</p>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-500">{t`More physical pages (e.g. 4-7, 10)`}</span>
            <input
              className="rounded-md border border-border bg-surface px-3 py-2"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
          <div>
            <button type="button" className={buttonClass} disabled={!all.length || actions.isLoading} onClick={parse}>
              {t`Parse selected pages (${all.length})`}
            </button>
          </div>
          <ApiErrorAlert error={actions.error} />
        </>
      )}
    </div>
  );
}
