import { useLingui } from '@lingui/react/macro';
import { ObjectId } from 'bson';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';

import {
  AddressFields,
  type AddressForm,
  EMPTY_ADDRESS_FORM,
  toAddress,
  useRequiredAddressErrors,
} from '../../../components/AddressFields';
import { ApiErrorAlert } from '../../../components/ApiErrorAlert';
import { buttonClass } from '../../../components/buttonStyles';
import { Dialog } from '../../../components/Dialog';
import { EmailListField, parseEmails } from '../../../components/EmailListField';
import { TextField } from '../../../components/Field';
import { useContractualLocationActions } from '../../../hooks/actions/use-contractual-location-actions';

const EMPTY = { contractualCode: '', contractualName: '', region: '', department: '', mailTo: '', mailCc: '' };

/** The dashboard's "add contractual location" dialog. Adding one clears the list's confirmation. */
export function AddContractualLocationDialog({
  open,
  onClose,
  contractId,
}: {
  open: boolean;
  onClose: () => void;
  contractId: string;
}) {
  const { t } = useLingui();
  const { createContractualLocation, isLoading, createError, resetCreate } = useContractualLocationActions();
  const addressErrors = useRequiredAddressErrors();
  const [form, setForm] = useState(EMPTY);
  const [address, setAddress] = useState<AddressForm>(EMPTY_ADDRESS_FORM);
  const [submitted, setSubmitted] = useState(false);

  const required = t`This field is required.`;
  const mailTo = parseEmails(form.mailTo);
  const mailCc = parseEmails(form.mailCc);
  const errors = submitted
    ? {
        ...(!form.contractualCode.trim() && { contractualCode: required }),
        ...(!form.contractualName.trim() && { contractualName: required }),
        ...(!form.region.trim() && { region: required }),
      }
    : {};
  const lineErrors = submitted ? addressErrors(address) : {};

  const close = () => {
    setForm(EMPTY);
    setAddress(EMPTY_ADDRESS_FORM);
    setSubmitted(false);
    resetCreate();
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    const invalid =
      !form.contractualCode.trim() ||
      !form.contractualName.trim() ||
      !form.region.trim() ||
      mailTo.invalid.length > 0 ||
      mailCc.invalid.length > 0 ||
      Object.keys(addressErrors(address)).length > 0;
    if (invalid) return;
    createContractualLocation({
      contract: new ObjectId(contractId),
      contractualCode: form.contractualCode.trim(),
      contractualName: form.contractualName.trim(),
      region: form.region.trim(),
      department: form.department.trim() || null,
      address: toAddress(address),
      mailTo: mailTo.emails,
      mailCc: mailCc.emails,
    }).then(
      () => {
        toast.success(t`Contractual location added.`);
        close();
      },
      () => undefined,
    );
  };

  const set = (key: keyof typeof EMPTY) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title={t`Add contractual location`}
      description={t`Adding a location clears the list's confirmation; confirm the list again afterwards.`}
      footer={
        <>
          <button type="button" className={buttonClass} onClick={close}>
            {t`Cancel`}
          </button>
          <button type="submit" form="add-contractual-location" className={buttonClass} disabled={isLoading}>
            {isLoading ? t`Adding…` : t`Add`}
          </button>
        </>
      }
    >
      <form id="add-contractual-location" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField
            label={t`Contractual code`}
            required
            value={form.contractualCode}
            error={errors.contractualCode}
            onChange={set('contractualCode')}
          />
          <TextField
            label={t`Contractual name`}
            required
            value={form.contractualName}
            error={errors.contractualName}
            onChange={set('contractualName')}
          />
          <TextField label={t`Region`} required value={form.region} error={errors.region} onChange={set('region')} />
          <TextField label={t`Department`} value={form.department} onChange={set('department')} />
          <EmailListField label={t`Mail to`} value={form.mailTo} onChange={set('mailTo')} showErrors={submitted} />
          <EmailListField label={t`Mail cc`} value={form.mailCc} onChange={set('mailCc')} showErrors={submitted} />
        </div>
        <AddressFields value={address} onChange={setAddress} errors={lineErrors} />
        <ApiErrorAlert error={createError} />
      </form>
    </Dialog>
  );
}
