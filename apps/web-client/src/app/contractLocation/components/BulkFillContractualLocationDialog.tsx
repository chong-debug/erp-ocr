import type { ContractualLocationPatch } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';
import { type FormEvent, useState } from 'react';

import { buttonClass } from '../../../components/buttonStyles';
import { Dialog } from '../../../components/Dialog';
import { TextField } from '../../../components/Field';

const EMPTY = { region: '', department: '' };

/**
 * The dashboard's bulk fill: filled fields are applied to every selected contractual location. Recipients and teams
 * are saferp contact and team IDs; erp-ocr has no contact or team records yet, so those fields are left out.
 */
export function BulkFillContractualLocationDialog({
  open,
  onClose,
  selectedCount,
  busy,
  onUpdate,
}: {
  open: boolean;
  onClose: () => void;
  selectedCount: number;
  busy: boolean;
  onUpdate: (patch: ContractualLocationPatch) => Promise<unknown>;
}) {
  const { t } = useLingui();
  const [form, setForm] = useState(EMPTY);
  const [empty, setEmpty] = useState(false);

  const close = () => {
    setForm(EMPTY);
    setEmpty(false);
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const patch: ContractualLocationPatch = {
      ...(form.region.trim() && { region: form.region.trim() }),
      ...(form.department.trim() && { department: form.department.trim() }),
    };
    if (Object.keys(patch).length === 0) {
      setEmpty(true);
      return;
    }
    void onUpdate(patch).then(close);
  };

  const set = (key: keyof typeof EMPTY) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t`Bulk update`}
      description={t`Updates ${selectedCount} contractual location(s). Only filled fields change.`}
      footer={
        <>
          <button type="button" className={buttonClass} onClick={close}>
            {t`Cancel`}
          </button>
          <button type="submit" form="bulk-fill-contractual-locations" className={buttonClass} disabled={busy}>
            {busy ? t`Updating…` : t`Update`}
          </button>
        </>
      }
    >
      <form id="bulk-fill-contractual-locations" onSubmit={submit} noValidate className="flex flex-col gap-3">
        <TextField label={t`Region`} value={form.region} onChange={set('region')} />
        <TextField label={t`Department`} value={form.department} onChange={set('department')} />
        {empty && <p className="m-0 text-sm text-danger">{t`Fill in at least one field.`}</p>}
      </form>
    </Dialog>
  );
}
