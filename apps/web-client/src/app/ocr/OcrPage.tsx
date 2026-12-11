import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { Muted } from '../../components/Section';
import { useServiceContracts } from '../../hooks/fetch/use-service-contracts';
import { Fs251ManagementPage } from '../fs251Upload/Fs251ManagementPage';
import { TenderManagementPage } from '../tenderUpload/TenderManagementPage';
import { CreateContractForm } from './CreateContractForm';

export type OcrTab = 'tender' | 'fs251';

/**
 * Choose or create a service contract, then work on its tender locations (core-server) or FS251 certificates
 * (SAIF OCR PoC).
 */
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
  const { serviceContracts, loading, error } = useServiceContracts();
  const [creating, setCreating] = useState(false);
  const selected =
    serviceContracts?.find((contract) => contract._id.toHexString() === contractId) ?? serviceContracts?.[0];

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
        {loading ? (
          <Muted>{t`Loading contracts…`}</Muted>
        ) : error || !serviceContracts ? (
          <ApiErrorAlert error={error} />
        ) : serviceContracts.length === 0 || creating ? (
          <>
            <p className="mb-3 mt-0 text-sm text-fg-muted">{t`Create a contract to hold its tender and certificates.`}</p>
            <CreateContractForm
              onCreated={(id) => {
                setCreating(false);
                onNavigate({ contract: id, tab });
              }}
              onCancel={serviceContracts.length > 0 ? () => setCreating(false) : undefined}
            />
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
              {t`Contract`}
              <select
                className="rounded-md border border-border bg-surface px-3 py-2 text-md text-fg"
                value={selected?._id.toHexString()}
                onChange={(event) => onNavigate({ contract: event.target.value, tab })}
              >
                {serviceContracts.map((contract) => (
                  <option key={contract._id.toHexString()} value={contract._id.toHexString()}>
                    {contract.jobNumber} · {contract.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={buttonClass} onClick={() => setCreating(true)}>
              {t`New contract`}
            </button>
          </div>
        )}
      </section>

      {selected && !creating && (
        <div className="rounded-lg border border-border bg-surface shadow-sm">
          <div role="tablist" className="flex border-b border-border">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => onNavigate({ contract: selected._id.toHexString(), tab: item.id })}
                className={`flex-1 cursor-pointer border-0 border-b-2 bg-transparent px-4 py-3 text-md font-500 ${
                  tab === item.id ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="p-4">
            {tab === 'tender' ? (
              <TenderManagementPage key={selected._id.toHexString()} contract={selected} />
            ) : (
              <Fs251ManagementPage key={selected._id.toHexString()} contract={selected} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
