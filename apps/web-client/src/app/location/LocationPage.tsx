import { LOCATION_SORT_FIELDS, type LocationFilter, type LocationResponse } from '@erp-ocr/contract/core';
import { LocationType } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { type FormEvent, useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { DataTable, type DataTableSort, toSortSpec } from '../../components/DataTable';
import { SelectField, TextField } from '../../components/Field';
import { Card, PageShell } from '../../components/PageShell';
import { AdvancedSearchActions, KeywordSearch, SearchArea } from '../../components/SearchArea';
import { useLocations } from '../../hooks/fetch/use-locations';
import { useNavigateForLinkEvent } from '../../hooks/use-navigate-for-link-event';
import { useLocationColumns, useLocationFieldLabels } from './columns';

const PER_PAGE = 20;

type Filter = Omit<LocationFilter, 'contract'>;
type DeadlinePreset = '' | 'expired' | 'within1Month' | 'within3Months';

const startOfToday = () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
};
const endOfDay = (date: Date) => {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end;
};
const addMonths = (date: Date, months: number) => {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
};

/** The dashboard's FS251 expiry presets; a preset overrides the from and to dates. */
function deadlineRange(
  preset: DeadlinePreset,
  after: string,
  before: string,
): Pick<Filter, 'fs251DeadlineAtFrom' | 'fs251DeadlineAtTo'> {
  const today = startOfToday();
  switch (preset) {
    case 'expired':
      return { fs251DeadlineAtTo: new Date(today.getTime() - 1) };
    case 'within1Month':
      return { fs251DeadlineAtFrom: today, fs251DeadlineAtTo: endOfDay(addMonths(today, 1)) };
    case 'within3Months':
      return { fs251DeadlineAtFrom: today, fs251DeadlineAtTo: endOfDay(addMonths(today, 3)) };
    default:
      return {
        ...(after && { fs251DeadlineAtFrom: new Date(`${after}T00:00:00`) }),
        ...(before && { fs251DeadlineAtTo: new Date(`${before}T23:59:59.999`) }),
      };
  }
}

/**
 * A contract's sites, after the dashboard's location overview (總覽). Sites are filed under contractual locations
 * and list the FS251 certificates filed under them; service requests, report copies and inspection schedules stay
 * in the ERP.
 */
export function LocationPage({ contractId }: { contractId: string }) {
  const { t } = useLingui();
  const [filter, setFilter] = useState<Filter>({});
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<DataTableSort>();
  const { navigateForLinkEvent } = useNavigateForLinkEvent();
  const columns = useLocationColumns((location, e) =>
    navigateForLinkEvent(
      {
        to: '/contracts/$contractId/locations/$locationId',
        params: { contractId, locationId: location._id.toHexString() },
      },
      e,
    ),
  );
  const { locations, totalItems, loading, error, refetch } = useLocations(contractId, {
    ...filter,
    skip: (page - 1) * PER_PAGE,
    limit: PER_PAGE,
    sort: toSortSpec(sort, LOCATION_SORT_FIELDS),
  });

  const applyFilter = (next: Filter) => {
    setFilter(next);
    setPage(1);
  };

  return (
    <PageShell title={t`Overview`} description={t`All sites of this contract.`}>
      <Card>
        <SearchArea
          baseSearch={
            <KeywordSearch
              value={filter.quickSearch ?? ''}
              placeholder={t`Search names, contractual names or codes, addresses…`}
              disabled={loading}
              onSearch={(keyword) => applyFilter(keyword ? { quickSearch: keyword } : {})}
            />
          }
        >
          <AdvancedSearch disabled={loading} onSearch={applyFilter} onClear={() => applyFilter({})} />
        </SearchArea>
        {error ? (
          <div>
            <ApiErrorAlert error={error} />
            <button type="button" className={`${buttonClass} mt-3`} onClick={() => void refetch()}>
              {t`Try again`}
            </button>
          </div>
        ) : (
          <DataTable<LocationResponse>
            maxHeight="max-h-[70vh]"
            columns={columns}
            rows={locations}
            rowKey={(location) => location._id.toHexString()}
            loading={loading}
            empty={t`No locations found. Sites are added under contractual locations, and FS251 matching will file them.`}
            sort={sort}
            onSortChange={(next) => {
              setSort(next);
              setPage(1);
            }}
            columnToggle
            total={t`${totalItems} location(s)`}
            paging={{ page, pageCount: Math.ceil(totalItems / PER_PAGE), onPageChange: setPage }}
          />
        )}
      </Card>
    </PageShell>
  );
}

interface SearchForm {
  type: LocationType | '';
  name: string;
  contractualName: string;
  contractualCode: string;
  address: string;
  chiAddress: string;
  preset: DeadlinePreset;
  after: string;
  before: string;
}

const EMPTY_FORM: SearchForm = {
  type: '',
  name: '',
  contractualName: '',
  contractualCode: '',
  address: '',
  chiAddress: '',
  preset: '',
  after: '',
  before: '',
};

function AdvancedSearch({
  disabled,
  onSearch,
  onClear,
}: {
  disabled: boolean;
  onSearch: (filter: Filter) => void;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const labels = useLocationFieldLabels();
  const [form, setForm] = useState(EMPTY_FORM);
  const set =
    <TKey extends keyof SearchForm>(key: TKey) =>
    (value: SearchForm[TKey]) =>
      setForm((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = (value: string) => value.trim() || undefined;
    onSearch({
      type: form.type || undefined,
      name: text(form.name),
      contractualName: text(form.contractualName),
      contractualCode: text(form.contractualCode),
      address: text(form.address),
      chiAddress: text(form.chiAddress),
      ...deadlineRange(form.preset, form.after, form.before),
    });
  };
  return (
    <form onSubmit={submit}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <SelectField
          label={labels.type}
          value={form.type}
          onChange={set('type')}
          options={[
            { value: '', label: t({ message: 'All', context: 'location type' }) },
            ...LocationType.options.map((option) => ({ value: option, label: option })),
          ]}
        />
        <TextField label={labels.name} value={form.name} onChange={set('name')} />
        <TextField label={labels.contractualName} value={form.contractualName} onChange={set('contractualName')} />
        <TextField label={labels.contractualCode} value={form.contractualCode} onChange={set('contractualCode')} />
        <TextField label={t`English address`} value={form.address} onChange={set('address')} />
        <TextField label={t`Chinese address`} value={form.chiAddress} onChange={set('chiAddress')} />
        <SelectField
          label={t`FS251 expiry`}
          value={form.preset}
          onChange={set('preset')}
          options={[
            { value: '', label: t({ message: 'All', context: 'FS251 expiry' }) },
            { value: 'expired', label: t`Expired` },
            { value: 'within1Month', label: t`Within 1 month` },
            { value: 'within3Months', label: t`Within 3 months` },
          ]}
        />
        <TextField
          label={t`FS251 expiry from`}
          type="date"
          value={form.after}
          disabled={!!form.preset}
          onChange={set('after')}
        />
        <TextField
          label={t`FS251 expiry to`}
          type="date"
          value={form.before}
          disabled={!!form.preset}
          onChange={set('before')}
        />
      </div>
      <AdvancedSearchActions
        disabled={disabled}
        onClear={() => {
          setForm(EMPTY_FORM);
          onClear();
        }}
      />
    </form>
  );
}
