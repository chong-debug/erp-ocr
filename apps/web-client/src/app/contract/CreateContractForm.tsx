import { useLingui } from '@lingui/react/macro';
import { type FormEvent, useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { useServiceContractActions } from '../../hooks/actions/use-service-contract-actions';

/** Create a service contract by job number and name. */
export function CreateContractForm({
  onCreated,
  onCancel,
}: {
  onCreated: (id: string) => void;
  onCancel?: () => void;
}) {
  const { t } = useLingui();
  const [jobNumber, setJobNumber] = useState('');
  const [name, setName] = useState('');
  const { createServiceContract, isLoading, error } = useServiceContractActions();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    createServiceContract({ jobNumber: jobNumber.trim(), name: name.trim() }).then(
      (contract) => onCreated(contract._id.toHexString()),
      () => undefined,
    );
  };
  const inputClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-md text-fg';

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
      <label className="flex flex-col gap-1 text-sm">
        {t`Job number`}
        <input
          className={inputClass}
          required
          maxLength={80}
          value={jobNumber}
          onChange={(e) => setJobNumber(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t`Contract name`}
        <input className={inputClass} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button type="submit" className={buttonClass} disabled={isLoading}>
          {isLoading ? t`Creating…` : t`Create contract`}
        </button>
        {onCancel && (
          <button type="button" className={buttonClass} onClick={onCancel}>
            {t`Cancel`}
          </button>
        )}
      </div>
      <div className="sm:col-span-3">
        <ApiErrorAlert error={error} />
      </div>
    </form>
  );
}
