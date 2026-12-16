import { TENDER_COLUMN_FIELDS, type TenderKeyword, type TenderKeywordColumn } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../../components/ApiErrorAlert';
import { primaryButtonClass } from '../../../components/buttonStyles';
import { SelectField, TextField } from '../../../components/Field';
import { Muted, Section } from '../../../components/Section';
import { useTenderKeywordActions } from '../../../hooks/actions/use-tender-keyword-actions';
import { useTenderKeywords } from '../../../hooks/fetch/use-tender-keywords';

/** The `ContractualLocation` fields a tender column can fill, in the Contractual locations table's column order. */
const COLUMNS: readonly TenderKeywordColumn[] = TENDER_COLUMN_FIELDS;

/**
 * The tender keyword list: printed column headers, each pointing to a location column. The templates take their
 * column headers from it and page discovery looks for it; models add the headers of tables they learn.
 */
export function TenderKeywordsPanel() {
  const { t } = useLingui();
  const { keywords, loading, error } = useTenderKeywords();
  const actions = useTenderKeywordActions();
  const [text, setText] = useState('');
  const [column, setColumn] = useState<TenderKeywordColumn>('contractualName');
  const labels: Record<TenderKeywordColumn, { title: string; hint: string }> = {
    contractualCode: { title: t`Contract Code`, hint: t`The item number printed beside each location.` },
    contractualName: { title: t`Contract Name`, hint: t`The location name.` },
    department: {
      title: t`Division`,
      hint: t`The department or division printed beside each location. Without this column, a department heading above the rows is used.`,
    },
    address: {
      title: t`Address`,
      hint: t`The address printed beside each location: English words fill English address 1, Chinese words Chinese address 1.`,
    },
    region: {
      title: t({ message: 'Region', context: 'saferp location field' }),
      hint: t`The region printed beside each location.`,
    },
    mailTo: { title: t`Recipients`, hint: t`Email addresses to send the location's reports to.` },
    mailCc: { title: t`CC`, hint: t`Email addresses to copy the location's reports to.` },
    defaultInspectionTeam: { title: t`Default Inspection Team`, hint: t`The team that inspects the location.` },
    defaultEmergencyCallTeam: {
      title: t`Default Emergency Call Team`,
      hint: t`The team called out to the location in an emergency.`,
    },
  };

  const add = () => {
    const value = text.trim();
    if (!value) return;
    actions.addKeyword({ text: value, column }).then(
      () => setText(''),
      () => undefined,
    );
  };
  const remove = (keyword: TenderKeyword) => {
    if (window.confirm(t`Remove "${keyword.text}" from ${labels[keyword.column].title}?`)) {
      void actions.removeKeyword({ text: keyword.text, column: keyword.column }).catch(() => undefined);
    }
  };

  if (error) return <ApiErrorAlert error={error} />;
  if (loading || !keywords) return <Muted>{t({ message: 'Loading…', context: 'tender' })}</Muted>;
  return (
    <div>
      <p className="mb-4 mt-0 text-fg-muted">
        {t`Column headers as printed in tenders, and the location column each one fills. A page that shows a Contract Name header and a price column, such as Unit Rate or Quantity, is read as the location schedule. Learn new structure and Auto extract add the headers of new tables here, marked AI. Every contract uses this list.`}
      </p>
      <Section title={t`Column keywords`}>
        <div className="flex flex-col gap-4">
          {COLUMNS.map((c) => (
            <div key={c}>
              <div className="font-500">{labels[c].title}</div>
              <div className="mb-1 text-xs text-fg-muted">{labels[c].hint}</div>
              <div className="flex flex-wrap gap-2">
                {keywords
                  .filter((k) => k.column === c)
                  .map((k) => (
                    <span
                      key={k.text}
                      className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-sm"
                    >
                      {k.text}
                      {k.source === 'ai' && (
                        <span className="rounded bg-warning-soft px-1 text-xs text-warning">{t`AI`}</span>
                      )}
                      <button
                        type="button"
                        className="ml-1 cursor-pointer border-0 bg-transparent p-0 text-fg-muted"
                        aria-label={t`Remove ${k.text}`}
                        disabled={actions.busy}
                        onClick={() => remove(k)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                {!keywords.some((k) => k.column === c) && (
                  <Muted>{t`No keywords yet: add one, or Learn new structure adds the headers it finds.`}</Muted>
                )}
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section title={t`Add a keyword`}>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <div className="w-64">
            <TextField label={t`Column header as printed`} value={text} onChange={setText} />
          </div>
          <div className="w-56">
            <SelectField
              label={t`Location column`}
              value={column}
              onChange={setColumn}
              options={COLUMNS.map((c) => ({ value: c, label: labels[c].title }))}
            />
          </div>
          <button type="submit" className={primaryButtonClass} disabled={actions.busy || !text.trim()}>
            {t`Add keyword`}
          </button>
        </form>
        <ApiErrorAlert error={actions.error} />
      </Section>
    </div>
  );
}
