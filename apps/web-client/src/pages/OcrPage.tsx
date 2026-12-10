import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { contractsQuery, createContract, exportUrl, ocrKeys, stateQuery } from '../api/ocrPoc';
import { Fs251Panel } from './ocr/Fs251Panel';
import { buttonClass, ErrorText, Muted } from './ocr/shared';
import { TenderPanel } from './ocr/TenderPanel';

export type OcrTab = 'tender' | 'fs251';

function CreateContractForm({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel?: () => void }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [number, setNumber] = useState('');
  const [title, setTitle] = useState('');
  const create = useMutation({
    mutationFn: createContract,
    onSuccess: async (contract) => {
      await queryClient.invalidateQueries({ queryKey: ocrKeys.contracts() });
      onCreated(contract.id);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({ number: number.trim(), title: title.trim() });
  };
  const inputClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-md text-fg';

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-sm">
        {t`Contract number`}
        <input
          className={inputClass}
          required
          maxLength={80}
          value={number}
          onChange={(e) => setNumber(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t`Contract title`}
        <input
          className={inputClass}
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <button type="submit" className={buttonClass} disabled={create.isPending}>
          {create.isPending ? t`Creating…` : t`Create contract`}
        </button>
        {onCancel && (
          <button type="button" className={buttonClass} onClick={onCancel}>
            {t`Cancel`}
          </button>
        )}
      </div>
      <div className="sm:col-span-3">
        <ErrorText error={create.error} />
      </div>
    </form>
  );
}

/** Tender location and FS251 OCR workbench backed by the standalone SAIF OCR PoC server. */
export function OcrPage({
  contractId,
  tab,
  onNavigate,
}: {
  contractId?: string;
  tab: OcrTab;
  onNavigate: (search: { contract?: string; tab?: OcrTab }) => void;
}) {
  const { t } = useLingui();
  const contracts = useQuery(contractsQuery());
  const [creating, setCreating] = useState(false);
  const selectedId = contractId ?? contracts.data?.[0]?.id;
  const state = useQuery({ ...stateQuery(selectedId ?? ''), enabled: Boolean(selectedId) });
  const busy = (state.data?.activeTasks.length ?? 0) > 0;

  const tabs: { id: OcrTab; label: string }[] = [
    { id: 'tender', label: t`Tender locations` },
    { id: 'fs251', label: t`FS251 upload` },
  ];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-8">
      <header>
        <h1 className="m-0 text-2xl font-600 tracking-tight">{t`Document OCR`}</h1>
        <p className="mb-0 mt-2 text-md text-fg-muted">
          {t`Upload tender PDFs and FS251 certificates, then review the extracted locations.`}
        </p>
      </header>

      <section className="rounded-lg border border-border bg-surface p-4 shadow-sm">
        {contracts.isPending ? (
          <Muted>{t`Loading contracts…`}</Muted>
        ) : contracts.isError ? (
          <ErrorText error={contracts.error} />
        ) : contracts.data.length === 0 || creating ? (
          <>
            <p className="mb-3 mt-0 text-sm text-fg-muted">{t`Create a contract to hold its tender and certificates.`}</p>
            <CreateContractForm
              onCreated={(id) => {
                setCreating(false);
                onNavigate({ contract: id, tab });
              }}
              onCancel={contracts.data.length > 0 ? () => setCreating(false) : undefined}
            />
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
              {t`Contract`}
              <select
                className="rounded-md border border-border bg-surface px-3 py-2 text-md text-fg"
                value={selectedId}
                disabled={busy}
                onChange={(event) => onNavigate({ contract: event.target.value, tab })}
              >
                {contracts.data.map((contract) => (
                  <option key={contract.id} value={contract.id}>
                    {contract.number || contract.id} · {contract.title}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setCreating(true)}>
              {t`New contract`}
            </button>
            {selectedId && (
              <a className={`${buttonClass} no-underline`} href={exportUrl(selectedId)} download>
                {t`Export JSON`}
              </a>
            )}
          </div>
        )}
        {busy && (
          <p className="mb-0 mt-3 text-sm text-warning">{t`Processing is running. Changes are locked until it finishes.`}</p>
        )}
      </section>

      {selectedId && !creating && (
        <div className="rounded-lg border border-border bg-surface shadow-sm">
          <div role="tablist" className="flex border-b border-border">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => onNavigate({ contract: selectedId, tab: item.id })}
                className={`flex-1 cursor-pointer border-0 border-b-2 bg-transparent px-4 py-3 text-md font-500 ${
                  tab === item.id ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="p-4">
            {state.isPending ? (
              <Muted>{t`Loading…`}</Muted>
            ) : state.isError ? (
              <ErrorText error={state.error} />
            ) : tab === 'tender' ? (
              <TenderPanel contractId={selectedId} state={state.data} busy={busy} />
            ) : (
              <Fs251Panel contractId={selectedId} state={state.data} busy={busy} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
