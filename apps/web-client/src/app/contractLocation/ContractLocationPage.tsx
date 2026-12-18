import type { ContractualLocation, ContractualLocationWithLocations, Location } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { type FormEvent, type MouseEvent, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { DataTable, type DataTableSort } from '../../components/DataTable';
import { TextField } from '../../components/Field';
import { LinkCell } from '../../components/LinkCell';
import { Card, PageShell } from '../../components/PageShell';
import { AdvancedSearchActions, KeywordSearch, SearchArea } from '../../components/SearchArea';
import { StatusPill } from '../../components/StatusPill';
import { useContractualLocationActions } from '../../hooks/actions/use-contractual-location-actions';
import { useContractualLocations } from '../../hooks/fetch/use-contractual-locations';
import { useAllLocations } from '../../hooks/fetch/use-locations';
import { useServiceContract } from '../../hooks/fetch/use-service-contracts';
import { useNavigateForLinkEvent } from '../../hooks/use-navigate-for-link-event';
import { useLocationGroupColumns } from './columns';
import { AddContractualLocationDialog } from './components/AddContractualLocationDialog';
import { AddSublocationDialog } from './components/AddSublocationDialog';
import { BulkFillContractualLocationDialog } from './components/BulkFillContractualLocationDialog';

const PER_PAGE = 10;

interface Search {
  keyword: string;
  contractualName: string;
  contractualCode: string;
}

const NO_SEARCH: Search = { keyword: '', contractualName: '', contractualCode: '' };

/** Each contractual location with the sites filed under its code. */
function toGroups(
  contractualLocations: readonly ContractualLocation[],
  sites: readonly Location[],
): ContractualLocationWithLocations[] {
  return contractualLocations.map((contractualLocation) => {
    const locations = sites.filter((site) => site.contractualCode === contractualLocation.contractualCode);
    return { contractualLocation, locationCount: locations.length, locations };
  });
}

const contains = (value: string | null | undefined, text: string) =>
  (value ?? '').toLowerCase().includes(text.toLowerCase());

/** The server's former filter: a quick search replaces the advanced fields, as in the dashboard. */
const matches =
  ({ keyword, contractualName, contractualCode }: Search) =>
  ({ contractualLocation: cl }: ContractualLocationWithLocations) =>
    keyword
      ? [
          cl.contractualCode,
          cl.contractualName,
          cl.department,
          cl.region,
          cl.address.address1,
          cl.address.chiAddress1,
        ].some((value) => contains(value, keyword))
      : contains(cl.contractualName, contractualName) && contains(cl.contractualCode, contractualCode);

/** Codes compare by their numbers, so item 2 comes before item 10 and A1.2 before A1.10. */
const byNumber = new Intl.Collator('en', { numeric: true }).compare;

/** Order by a clicked column; with none, the list keeps the order the server gives, the tender's. */
function sortGroups(groups: ContractualLocationWithLocations[], sort: DataTableSort | undefined) {
  const value = (group: ContractualLocationWithLocations) =>
    sort?.id === 'contractualName'
      ? group.contractualLocation.contractualName
      : group.contractualLocation.contractualCode;
  if (!sort) return groups;
  const direction = sort.desc ? -1 : 1;
  return groups.toSorted(
    (a, b) =>
      direction * (sort.id === 'locationCount' ? a.locationCount - b.locationCount : byNumber(value(a), value(b))),
  );
}

/**
 * A contract's contractual locations with the sites filed under each, after the dashboard's `ContractLocationPage`.
 * The list's confirmation, which gates FS251 matching, is shown and set here.
 */
export function ContractLocationPage({ contractId }: { contractId: string }) {
  const { t } = useLingui();
  const { serviceContract } = useServiceContract(contractId);
  const [search, setSearch] = useState<Search>(NO_SEARCH);
  const [page, setPage] = useState(1);
  // No sort keeps the tender's order, as the finished tender job shows it.
  const [sort, setSort] = useState<DataTableSort>();
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [bulkFilling, setBulkFilling] = useState(false);
  const [addLocationTo, setAddLocationTo] = useState<ContractualLocation>();
  const actions = useContractualLocationActions();

  const contractual = useContractualLocations(contractId);
  const sites = useAllLocations(contractId);
  const loading = contractual.loading || sites.loading;
  const error = contractual.error ?? sites.error;
  const refetch = () => Promise.all([contractual.refetch(), sites.refetch()]);
  const matching = useMemo(
    () => sortGroups(toGroups(contractual.locations ?? [], sites.locations ?? []).filter(matches(search)), sort),
    [contractual.locations, sites.locations, search, sort],
  );
  const totalGroups = matching.length;
  const groups = contractual.locations && matching.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const { navigateForLinkEvent } = useNavigateForLinkEvent();
  // Left click: this tab; right click: a new tab, as in the dashboard.
  const columns = useLocationGroupColumns(setAddLocationTo, (contractualLocation, e) =>
    navigateForLinkEvent(
      {
        to: '/contracts/$contractId/contractual-locations/group/$contractualLocationId',
        params: { contractId, contractualLocationId: contractualLocation._id.toHexString() },
      },
      e,
    ),
  );
  const confirmed = !!serviceContract?.locationsConfirmedAt;

  const applySearch = (next: Search) => {
    setSearch(next);
    setPage(1);
    setSelection(new Set());
  };

  const bulkUpdate = async (patch: Parameters<typeof actions.bulkUpdateContractualLocations>[0]['patch']) => {
    const ids = (groups ?? [])
      .filter((group) => selection.has(group.contractualLocation._id.toHexString()))
      .map((group) => group.contractualLocation._id);
    const { updated, failed } = await actions.bulkUpdateContractualLocations({ ids, patch });
    if (failed) toast.error(t`${failed} contractual location(s) could not be updated.`);
    else toast.success(t`Updated ${updated} contractual location(s).`);
    setSelection(new Set());
  };
  return (
    <PageShell
      title={t`Contractual locations`}
      description={t`Manage the contract's locations and the sites filed under each.`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={confirmed ? 'confirmed' : 'not_confirmed'} />
          <button
            type="button"
            className={buttonClass}
            disabled={actions.isLoading || confirmed || totalGroups === 0}
            title={t`Confirming marks the list final so FS251 matching can start.`}
            onClick={() => void actions.confirmContractualLocations(contractId).catch(() => undefined)}
          >
            {confirmed ? t`List confirmed` : t`Confirm list`}
          </button>
        </div>
      }
    >
      <ApiErrorAlert error={actions.error} />
      <Card>
        <SearchArea
          baseSearch={
            <KeywordSearch
              value={search.keyword}
              placeholder={t`Search contractual names or codes…`}
              disabled={loading}
              onSearch={(keyword) => applySearch({ ...NO_SEARCH, keyword })}
            />
          }
        >
          <AdvancedSearch
            // Remount so the fields follow a quick search or clear.
            key={`${search.contractualName}|${search.contractualCode}`}
            value={search}
            disabled={loading}
            onSearch={(fields) => applySearch({ ...fields, keyword: '' })}
            onClear={() => applySearch(NO_SEARCH)}
          />
        </SearchArea>
        {error ? (
          <div>
            <ApiErrorAlert error={error} />
            <button type="button" className={`${buttonClass} mt-3`} onClick={() => void refetch()}>
              {t`Try again`}
            </button>
          </div>
        ) : (
          <DataTable<ContractualLocationWithLocations>
            maxHeight="max-h-[70vh]"
            columns={columns}
            rows={groups}
            rowKey={(group) => group.contractualLocation._id.toHexString()}
            loading={loading}
            empty={t`No contractual locations yet. Adopt a tender list or add one.`}
            sort={sort}
            onSortChange={(next) => {
              setSort(next);
              setPage(1);
              setSelection(new Set());
            }}
            selection={selection}
            onSelectionChange={setSelection}
            columnToggle
            total={t`${totalGroups} contractual location(s)`}
            paging={{ page, pageCount: Math.ceil(totalGroups / PER_PAGE), onPageChange: setPage }}
            toolbar={
              <>
                {selection.size > 0 && <span className="text-sm text-accent">{t`${selection.size} selected`}</span>}
                <button
                  type="button"
                  className={buttonClass}
                  disabled={selection.size > 0}
                  onClick={() => setAdding(true)}
                >
                  {t`Add contractual location`}
                </button>
                {selection.size > 0 && (
                  <button type="button" className={buttonClass} onClick={() => setBulkFilling(true)}>
                    {t`Bulk update (${selection.size})`}
                  </button>
                )}
              </>
            }
            renderSubRow={(group) => (
              <GroupLocations
                group={group}
                onNavigateToLocation={(location, e) =>
                  navigateForLinkEvent(
                    {
                      to: '/contracts/$contractId/contractual-locations/$locationId',
                      params: { contractId, locationId: location._id.toHexString() },
                    },
                    e,
                  )
                }
              />
            )}
            canExpand={(group) => group.locations.length > 0}
          />
        )}
      </Card>

      <AddContractualLocationDialog open={adding} onClose={() => setAdding(false)} contractId={contractId} />
      <BulkFillContractualLocationDialog
        open={bulkFilling}
        onClose={() => setBulkFilling(false)}
        selectedCount={selection.size}
        busy={actions.isLoading}
        onUpdate={bulkUpdate}
      />
      {addLocationTo && (
        <AddSublocationDialog
          key={addLocationTo._id.toHexString()}
          contractualLocation={addLocationTo}
          onClose={() => setAddLocationTo(undefined)}
        />
      )}
    </PageShell>
  );
}

function AdvancedSearch({
  value,
  disabled,
  onSearch,
  onClear,
}: {
  value: Search;
  disabled: boolean;
  onSearch: (fields: Search) => void;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const [contractualName, setContractualName] = useState(value.contractualName);
  const [contractualCode, setContractualCode] = useState(value.contractualCode);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch({ keyword: '', contractualName: contractualName.trim(), contractualCode: contractualCode.trim() });
  };
  return (
    <form onSubmit={submit}>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <TextField label={t`Contractual name`} value={contractualName} onChange={setContractualName} />
        <TextField label={t`Contractual code`} value={contractualCode} onChange={setContractualCode} />
      </div>
      <AdvancedSearchActions
        disabled={disabled}
        onClear={() => {
          setContractualName('');
          setContractualCode('');
          onClear();
        }}
      />
    </form>
  );
}

/** The sites filed under one contractual location, shown when its row is expanded; a site's code opens it. */
function GroupLocations({
  group,
  onNavigateToLocation,
}: {
  group: ContractualLocationWithLocations;
  onNavigateToLocation: (location: Location, e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useLingui();
  if (group.locations.length === 0) {
    return (
      <p className="m-0 border-l-2 border-border bg-bg-subtle px-6 py-4 text-sm text-fg-muted">{t`No locations filed here yet.`}</p>
    );
  }
  // saferp's 總覽 headings for a sublocation: 地點代碼, 地點名稱, 地點名稱（中文）, 類別.
  const heads = [
    t({ message: 'Location code', context: 'sublocation' }),
    t({ message: 'Location name', context: 'sublocation' }),
    t({ message: 'Location name (Chinese)', context: 'sublocation' }),
    t({ message: 'Type', context: 'sublocation' }),
  ];
  return (
    <div className="border-l-2 border-accent bg-bg-subtle">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} className="border-b border-border px-3 py-2 text-left text-xs font-500 text-fg-muted">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {group.locations.map((location) => (
            <tr key={location._id.toHexString()}>
              <td className="border-b border-border px-3 py-2">
                <LinkCell value={location.name} onClick={(e) => onNavigateToLocation(location, e)} />
              </td>
              <td className="border-b border-border px-3 py-2">{location.address.address1 || '—'}</td>
              <td className="border-b border-border px-3 py-2">{location.address.chiAddress1 || '—'}</td>
              <td className="border-b border-border px-3 py-2 font-500">{location.type || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
