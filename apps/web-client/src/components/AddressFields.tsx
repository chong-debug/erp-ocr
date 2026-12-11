import type { Address } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { TextField } from './Field';

export const ADDRESS_KEYS = ['address1', 'address2', 'address3', 'chiAddress1', 'chiAddress2', 'chiAddress3'] as const;
export type AddressKey = (typeof ADDRESS_KEYS)[number];
export type AddressForm = Record<AddressKey, string>;

export const EMPTY_ADDRESS_FORM: AddressForm = {
  address1: '',
  address2: '',
  address3: '',
  chiAddress1: '',
  chiAddress2: '',
  chiAddress3: '',
};

export const toAddressForm = (address: Address): AddressForm => ({
  address1: address.address1,
  address2: address.address2 ?? '',
  address3: address.address3 ?? '',
  chiAddress1: address.chiAddress1,
  chiAddress2: address.chiAddress2 ?? '',
  chiAddress3: address.chiAddress3 ?? '',
});

/** Trimmed lines; empty optional lines are stored as null like saferp. */
export const toAddress = (form: AddressForm): Address => ({
  address1: form.address1.trim(),
  address2: form.address2.trim() || null,
  address3: form.address3.trim() || null,
  chiAddress1: form.chiAddress1.trim(),
  chiAddress2: form.chiAddress2.trim() || null,
  chiAddress3: form.chiAddress3.trim() || null,
});

/** Labels for the six address lines, shared by forms and table headers. */
export function useAddressLabels(): Record<AddressKey, string> {
  const { t } = useLingui();
  return {
    address1: t`English address 1`,
    address2: t`English address 2`,
    address3: t`English address 3`,
    chiAddress1: t`Chinese address 1`,
    chiAddress2: t`Chinese address 2`,
    chiAddress3: t`Chinese address 3`,
  };
}

/** English lines beside Chinese lines; the first line of each is required, as in the dashboard. */
export function AddressFields({
  value,
  onChange,
  errors,
}: {
  value: AddressForm;
  onChange: (value: AddressForm) => void;
  errors?: Partial<Record<AddressKey, string>>;
}) {
  const labels = useAddressLabels();
  const column = (keys: readonly AddressKey[]) => (
    <div className="flex flex-col gap-3">
      {keys.map((key) => (
        <TextField
          key={key}
          label={labels[key]}
          required={key === 'address1' || key === 'chiAddress1'}
          value={value[key]}
          error={errors?.[key]}
          onChange={(next) => onChange({ ...value, [key]: next })}
        />
      ))}
    </div>
  );
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {column(['address1', 'address2', 'address3'])}
      {column(['chiAddress1', 'chiAddress2', 'chiAddress3'])}
    </div>
  );
}

/** Errors for empty required lines. */
export function useRequiredAddressErrors() {
  const { t } = useLingui();
  return (form: AddressForm): Partial<Record<AddressKey, string>> => ({
    ...(!form.address1.trim() && { address1: t`English address line 1 is required.` }),
    ...(!form.chiAddress1.trim() && { chiAddress1: t`Chinese address line 1 is required.` }),
  });
}
