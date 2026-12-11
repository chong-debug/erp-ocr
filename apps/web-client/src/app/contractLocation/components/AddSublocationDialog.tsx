import { type ContractualLocation, InspectionFrequency, LocationType } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';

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
import { SelectField, TextField } from '../../../components/Field';
import { useLocationActions } from '../../../hooks/actions/use-location-actions';
import { useInspectionFrequencyLabels, useWeekdayNames } from '../../location/columns';

const toMinutes = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** The dashboard's opening-hours input: the chosen weekdays share one time range. */
function OpeningHoursField({
  days,
  onDaysChange,
  from,
  onFromChange,
  to,
  onToChange,
  error,
}: {
  days: readonly number[];
  onDaysChange: (days: number[]) => void;
  from: string;
  onFromChange: (value: string) => void;
  to: string;
  onToChange: (value: string) => void;
  error?: string;
}) {
  const { t } = useLingui();
  const weekdays = useWeekdayNames();
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0 text-sm">
      <legend className="mb-1 p-0 font-500">{t`Opening hours`}</legend>
      <div className="flex flex-wrap gap-3">
        {weekdays.map((weekday, index) => {
          const day = index + 1;
          return (
            <label key={day} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={days.includes(day)}
                onChange={(event) =>
                  onDaysChange(
                    event.target.checked ? [...days, day].sort((a, b) => a - b) : days.filter((d) => d !== day),
                  )
                }
              />
              {weekday}
            </label>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-3 md:max-w-sm">
        <TextField label={t`Opens`} type="time" value={from} onChange={onFromChange} disabled={!days.length} />
        <TextField label={t`Closes`} type="time" value={to} onChange={onToChange} disabled={!days.length} />
      </div>
      {error && <span className="text-xs text-danger">{error}</span>}
    </fieldset>
  );
}

/**
 * The dashboard's "add location" for a contractual location, without teams and service requests. The name and
 * address start from the contractual location.
 */
export function AddSublocationDialog({
  contractualLocation,
  onClose,
}: {
  contractualLocation: ContractualLocation;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const { createLocation, isLoading, error } = useLocationActions();
  const addressErrors = useRequiredAddressErrors();
  const frequencies = useInspectionFrequencyLabels();
  const [name, setName] = useState(contractualLocation.contractualName);
  const [type, setType] = useState<LocationType | ''>('');
  const [address, setAddress] = useState<AddressForm>(toAddressForm(contractualLocation.address));
  const [deadline, setDeadline] = useState('');
  const [organization, setOrganization] = useState('');
  const [division, setDivision] = useState('');
  const [frequency, setFrequency] = useState<InspectionFrequency>('Quarterly');
  const [openDays, setOpenDays] = useState<number[]>([]);
  const [opens, setOpens] = useState('09:00');
  const [closes, setCloses] = useState('18:00');
  const [remarks, setRemarks] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const required = t`This field is required.`;
  const hoursValid = !openDays.length || (Boolean(opens && closes) && toMinutes(opens) < toMinutes(closes));
  const errors = submitted
    ? {
        ...(!name.trim() && { name: required }),
        ...(!type && { type: required }),
        ...(!deadline && { deadline: required }),
        ...(!hoursValid && { hours: t`Closing time must be after opening time.` }),
      }
    : {};

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!name.trim() || !type || !deadline || !hoursValid || Object.keys(addressErrors(address)).length > 0) return;
    createLocation({
      contract: contractualLocation.contract,
      contractualCode: contractualLocation.contractualCode,
      name: name.trim(),
      type,
      organization: organization.trim() || null,
      division: division.trim() || null,
      address: toAddress(address),
      inspectionFrequency: frequency,
      normalOpeningPeriods: openDays.map((dayOfWeek) => ({
        dayOfWeek,
        from: toMinutes(opens),
        to: toMinutes(closes),
      })),
      // The deadline is the end of the chosen day, as in the dashboard.
      fs251DeadlineAt: new Date(`${deadline}T23:59:59.999`),
      remarks: remarks.trim(),
    }).then(
      () => {
        toast.success(t`Location added.`);
        onClose();
      },
      () => undefined,
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t`Add location`}
      description={`${contractualLocation.contractualCode} · ${contractualLocation.contractualName}`}
      footer={
        <>
          <button type="button" className={buttonClass} onClick={onClose}>
            {t`Cancel`}
          </button>
          <button type="submit" form="add-sublocation" className={buttonClass} disabled={isLoading}>
            {isLoading ? t`Adding…` : t`Add`}
          </button>
        </>
      }
    >
      <form id="add-sublocation" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField label={t`Location name`} required value={name} error={errors.name} onChange={setName} />
          <SelectField
            label={t`Location type`}
            required
            value={type}
            error={errors.type}
            onChange={setType}
            options={[
              { value: '', label: t`Choose a type` },
              ...LocationType.options.map((option) => ({ value: option, label: option })),
            ]}
          />
          <TextField
            label={t`FS251 expiry date`}
            type="date"
            required
            value={deadline}
            error={errors.deadline}
            onChange={setDeadline}
          />
          <SelectField
            label={t`Inspection frequency`}
            required
            value={frequency}
            onChange={setFrequency}
            options={InspectionFrequency.options.map((option) => ({ value: option, label: frequencies[option] }))}
          />
          <TextField label={t`Organization`} value={organization} onChange={setOrganization} />
          <TextField label={t`Division`} value={division} onChange={setDivision} />
          <TextField label={t`Remarks`} value={remarks} onChange={setRemarks} />
        </div>
        <OpeningHoursField
          days={openDays}
          onDaysChange={setOpenDays}
          from={opens}
          onFromChange={setOpens}
          to={closes}
          onToChange={setCloses}
          error={errors.hours}
        />
        <AddressFields value={address} onChange={setAddress} errors={submitted ? addressErrors(address) : {}} />
        <ApiErrorAlert error={error} />
      </form>
    </Dialog>
  );
}
