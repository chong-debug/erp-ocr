import type { ContractualLocationPatch } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';
import { type FormEvent, useState } from 'react';

import { buttonClass } from '../../../components/buttonStyles';
import { Dialog } from '../../../components/Dialog';
import { EmailListField, parseEmails } from '../../../components/EmailListField';
import { TextField } from '../../../components/Field';

const EMPTY = { region: '', department: '', mailTo: '', mailCc: '' };

/**
 * The dashboard's bulk fill: filled fields are applied to every selected contractual location, and mail recipients
 * replace the existing ones. erp-ocr has no teams, so the team fields are left out.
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
  const [submitted, setSubmitted] = useState(false);
  const mailTo = parseEmails(form.mailTo);
  const mailCc = parseEmails(form.mailCc);

  const close = () => {
    setForm(EMPTY);
    setEmpty(false);
    setSubmitted(false);
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (mailTo.invalid.length || mailCc.invalid.length) return;
    const patch: ContractualLocationPatch = {
      ...(form.region.trim() && { region: form.region.trim() }),
      ...(form.department.trim() && { department: form.department.trim() }),
      ...(mailTo.emails.length && { mailTo: mailTo.emails }),
      ...(mailCc.emails.length && { mailCc: mailCc.emails }),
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
        <EmailListField label={t`Mail to`} value={form.mailTo} onChange={set('mailTo')} showErrors={submitted} />
        <EmailListField label={t`Mail cc`} value={form.mailCc} onChange={set('mailCc')} showErrors={submitted} />
        {empty && <p className="m-0 text-sm text-danger">{t`Fill in at least one field.`}</p>}
      </form>
    </Dialog>
  );
}
