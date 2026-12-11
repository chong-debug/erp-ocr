import type { DraftContractualLocation, Geometry } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { type FormEvent, useState } from 'react';

import {
  AddressFields,
  type AddressForm,
  toAddress,
  toAddressForm,
  useRequiredAddressErrors,
} from '../../../components/AddressFields';
import { ApiErrorAlert } from '../../../components/ApiErrorAlert';
import { buttonClass } from '../../../components/buttonStyles';
import { Dialog } from '../../../components/Dialog';
import { ReadOnlyField, TextField } from '../../../components/Field';

/**
 * A WGS84 point from typed longitude and latitude. Both empty means no point; one alone or a non-number is invalid.
 */
export function parseLngLat(longitude: string, latitude: string): Geometry | null | 'invalid' {
  const lng = longitude.trim();
  const lat = latitude.trim();
  if (!lng && !lat) return null;
  const point = [Number(lng), Number(lat)];
  if (!lng || !lat || point.some(Number.isNaN)) return 'invalid';
  return { type: 'Point', coordinates: point };
}

const coordinate = (draft: DraftContractualLocation, index: number) => {
  const value = draft.geometry?.coordinates[index];
  return value === undefined ? '' : String(value);
};

/** The dashboard's tender location edit form; teams stay in the ERP. Saving stores the draft at once. */
export function TenderLocationEditDialog({
  draft,
  busy,
  error,
  onSave,
  onClose,
}: {
  draft: DraftContractualLocation;
  busy: boolean;
  error: unknown;
  onSave: (updated: DraftContractualLocation) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const addressErrors = useRequiredAddressErrors();
  const [form, setForm] = useState({
    contractualCode: draft.contractualCode ?? '',
    contractualName: draft.contractualName,
    region: draft.region,
    district: draft.district ?? '',
    department: draft.department ?? '',
    category: draft.category ?? '',
    geoAddress: draft.geoAddress ?? '',
    longitude: coordinate(draft, 0),
    latitude: coordinate(draft, 1),
  });
  const [address, setAddress] = useState<AddressForm>(toAddressForm(draft.address));
  const [submitted, setSubmitted] = useState(false);

  const geometry = parseLngLat(form.longitude, form.latitude);
  const required = t`This field is required.`;
  const errors = submitted
    ? {
        ...(!form.contractualName.trim() && { contractualName: required }),
        ...(!form.region.trim() && { region: required }),
        ...(geometry === 'invalid' && { longitude: t`Enter longitude and latitude together, as numbers.` }),
      }
    : {};
  const lineErrors = submitted ? addressErrors(address) : {};

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (
      !form.contractualName.trim() ||
      !form.region.trim() ||
      geometry === 'invalid' ||
      Object.keys(addressErrors(address)).length > 0
    )
      return;
    const optional = (value: string) => value.trim() || null;
    onSave({
      ...draft,
      contractualCode: optional(form.contractualCode),
      contractualName: form.contractualName.trim(),
      region: form.region.trim(),
      district: optional(form.district),
      department: optional(form.department),
      category: optional(form.category),
      geoAddress: optional(form.geoAddress),
      geometry,
      address: toAddress(address),
    });
  };

  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t`Edit contractual location (draft)`}
      footer={
        <>
          <button type="button" className={buttonClass} onClick={onClose}>
            {t`Cancel`}
          </button>
          <button type="submit" form="tender-location-edit" className={buttonClass} disabled={busy}>
            {busy ? t`Saving…` : t`Save`}
          </button>
        </>
      }
    >
      <form id="tender-location-edit" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField
            label={t`Item / contractual code`}
            value={form.contractualCode}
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
          <TextField label={t`District`} value={form.district} onChange={set('district')} />
          <TextField label={t`Department`} value={form.department} onChange={set('department')} />
          <TextField label={t`Category`} value={form.category} onChange={set('category')} />
        </div>
        <AddressFields value={address} onChange={setAddress} errors={lineErrors} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <TextField label={t`Geo address (display)`} value={form.geoAddress} onChange={set('geoAddress')} />
          <TextField
            label={t`Longitude (WGS84)`}
            value={form.longitude}
            error={errors.longitude}
            hint={t`Fill in with the latitude.`}
            onChange={set('longitude')}
          />
          <TextField
            label={t`Latitude (WGS84)`}
            value={form.latitude}
            hint={t`Fill in with the longitude.`}
            onChange={set('latitude')}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <ReadOnlyField
            label={t`Source page`}
            value={draft.sourcePage || '—'}
            hint={t`Set by extraction; it cannot be edited here.`}
          />
          <ReadOnlyField
            label={t`Geo score`}
            value={draft.geoScore ?? '—'}
            hint={t`Set by geocoding; it cannot be edited here.`}
          />
        </div>
        <ApiErrorAlert error={error} />
      </form>
    </Dialog>
  );
}
