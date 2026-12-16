import type { DraftContractualLocation, TenderJobProgressResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { toast } from 'sonner';

import { ADDRESS_KEYS, type AddressKey, useAddressLabels } from '../../../components/AddressFields';
import { ApiErrorAlert } from '../../../components/ApiErrorAlert';
import { buttonClass } from '../../../components/buttonStyles';
import { DataTable } from '../../../components/DataTable';
import { Dialog } from '../../../components/Dialog';
import { TextField } from '../../../components/Field';
import { StatusPill } from '../../../components/StatusPill';
import { useTenderActions } from '../../../hooks/actions/use-tender-actions';
import { useTenderJobDraftLocations } from '../../../hooks/fetch/use-tender-jobs';
import { useActionLabel } from '../columns';
import { isAiRow, useDraftLocationColumns } from '../locationColumns';
import { TenderJobSections } from './TenderJobSections';
import { parseLngLat, TenderLocationEditDialog } from './TenderLocationEditDialog';

const FIELD_KEYS = ['department', 'region', 'district', 'category', 'geoAddress'] as const;
type BatchKey = (typeof FIELD_KEYS)[number] | AddressKey | 'longitude' | 'latitude';
type BatchForm = Record<BatchKey, string>;

const EMPTY_BATCH: BatchForm = {
  department: '',
  region: '',
  district: '',
  category: '',
  geoAddress: '',
  address1: '',
  address2: '',
  address3: '',
  chiAddress1: '',
  chiAddress2: '',
  chiAddress3: '',
  longitude: '',
  latitude: '',
};

/** Merge the filled batch fields into one draft, as the dashboard's `mergeBatchFormIntoDraft` does. */
function mergeBatch(draft: DraftContractualLocation, batch: BatchForm): DraftContractualLocation {
  const filled = (key: BatchKey) => batch[key].trim();
  const next = { ...draft, address: { ...draft.address } };
  for (const key of FIELD_KEYS) if (filled(key)) next[key] = filled(key);
  for (const key of ADDRESS_KEYS) if (filled(key)) next.address[key] = filled(key);
  const geometry = parseLngLat(batch.longitude, batch.latitude);
  if (geometry && geometry !== 'invalid') next.geometry = geometry;
  return next;
}

/**
 * Review a finished job's draft locations, after the dashboard's `TenderJobEditDialog`: correct rows one by one or
 * in bulk, then upload them to the contract, which replaces its location list. Teams stay in the ERP, so they are
 * neither shown nor required.
 */
export function TenderJobEditDialog({ job, onClose }: { job: TenderJobProgressResult; onClose: () => void }) {
  const { t } = useLingui();
  const addressLabels = useAddressLabels();
  const { locations, loading, error } = useTenderJobDraftLocations(job.jobId);
  const actions = useTenderActions();
  const actionLabel = useActionLabel();
  const [search, setSearch] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState<BatchForm>(EMPTY_BATCH);
  const [batchOpen, setBatchOpen] = useState(true);
  const [editing, setEditing] = useState<DraftContractualLocation>();
  const columns = useDraftLocationColumns(setEditing);

  const query = search.trim().toLowerCase();
  const filtering = Boolean(query) || warningsOnly;
  const filtered = filtering
    ? locations?.filter(
        (draft) =>
          (!warningsOnly || (draft.warnings?.length ?? 0) > 0) &&
          ((draft.contractualCode ?? '').toLowerCase().includes(query) ||
            draft.contractualName.toLowerCase().includes(query)),
      )
    : locations;
  const aiRows = locations?.filter(isAiRow).length ?? 0;
  const batchGeometry = parseLngLat(batch.longitude, batch.latitude);
  const hasBatchInput = Object.values(batch).some((value) => value.trim());

  const applyBatch = () => {
    const targets = (locations ?? []).filter((draft) => selection.has(draft._id.toHexString()));
    if (!targets.length || !hasBatchInput || batchGeometry === 'invalid') return;
    actions
      .patchJobDraftLocations(
        job.jobId,
        targets.map((draft) => mergeBatch(draft, batch)),
      )
      .then(
        () => toast.success(t`Saved ${targets.length} draft location(s).`),
        () => undefined,
      );
  };

  const upload = () => {
    const count = locations?.length ?? 0;
    if (
      !window.confirm(
        t`Replace the contract's location list with these ${count} location(s)? The list must then be confirmed again.`,
      )
    )
      return;
    actions.adoptJobDraftLocations(job.jobId).then(
      () => {
        toast.success(t`Contractual locations uploaded.`);
        onClose();
      },
      () => undefined,
    );
  };

  const batchFields: [BatchKey, string][] = [
    ['department', t`Department`],
    ['region', t`Region`],
    ['district', t`District`],
    ['category', t`Category`],
    ['geoAddress', t`Geo address`],
    ...ADDRESS_KEYS.map((key): [BatchKey, string] => [key, addressLabels[key]]),
    ['longitude', t`Longitude (WGS84)`],
    ['latitude', t`Latitude (WGS84)`],
  ];

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="xl"
        title={job.documentName}
        description={
          job.result && (
            <span className="flex flex-wrap items-center gap-2">
              <StatusPill status={job.result.status} />
              {job.adoptedAt && <StatusPill status="in_use" />}
              <span>{t`Select rows in the table, then apply fields to them under "Bulk update". Only selected rows change.`}</span>
            </span>
          )
        }
        footer={
          <>
            <button type="button" className={buttonClass} onClick={onClose}>
              {t`Cancel`}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={!locations?.length || actions.isAdopting || loading}
              onClick={upload}
            >
              {actions.isAdopting ? t`Uploading…` : t`Upload to contract`}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {job.action !== 'parse' && (
            <p className="m-0 rounded-md bg-warning-soft p-3 text-sm text-warning">
              {t`Extracted with ${actionLabel(job)}.`}{' '}
              {aiRows > 0 &&
                t`${aiRows} row(s) were read by a model (marked ✦); check them against the source page before uploading.`}
            </p>
          )}
          {job.result?.warnings.map((warning) => (
            <p key={warning} className="m-0 text-sm text-warning">
              ⚑ {warning}
            </p>
          ))}
          <TenderJobSections job={job} />
          <div className="flex flex-wrap items-end gap-4">
            <div className="max-w-md flex-1">
              <TextField
                label={t`Filter locations`}
                type="search"
                placeholder={t`Search item numbers or contractual names…`}
                value={search}
                onChange={setSearch}
                hint={filtering ? t`Showing ${filtered?.length ?? 0} of ${locations?.length ?? 0}` : undefined}
              />
            </div>
            <label className="mb-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={warningsOnly}
                onChange={(event) => setWarningsOnly(event.target.checked)}
              />
              {t`Rows with warnings`}
            </label>
          </div>
          {error ? (
            <ApiErrorAlert error={error} />
          ) : (
            <DataTable
              maxHeight="max-h-[min(45vh,400px)]"
              columns={columns}
              rows={filtered}
              rowKey={(draft) => draft._id.toHexString()}
              loading={loading}
              empty={locations?.length ? t`No locations match the filter.` : t`No locations were extracted.`}
              selection={selection}
              onSelectionChange={setSelection}
              columnToggle
              total={selection.size > 0 ? t`${selection.size} row(s) selected` : undefined}
            />
          )}

          <section className="overflow-hidden rounded-md border border-border">
            <button
              type="button"
              aria-expanded={batchOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-bg-subtle px-3 py-2.5 text-left text-fg hover:bg-bg-hover"
              onClick={() => setBatchOpen((open) => !open)}
            >
              <span>
                <span className="font-500">{t`Bulk update (selected rows)`}</span>
                <span className="mt-0.5 block text-xs text-fg-muted">
                  {t`Only filled fields are applied. Contractual name, code, source page and geo score are not included.`}
                </span>
              </span>
              <span aria-hidden>{batchOpen ? '▾' : '▸'}</span>
            </button>
            {batchOpen && (
              <div className="flex flex-col gap-3 border-t border-border p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {batchFields.map(([key, label]) => (
                    <TextField
                      key={key}
                      label={label}
                      value={batch[key]}
                      error={
                        key === 'longitude' && batchGeometry === 'invalid'
                          ? t`Enter longitude and latitude together, as numbers.`
                          : undefined
                      }
                      onChange={(value) => setBatch((current) => ({ ...current, [key]: value }))}
                    />
                  ))}
                </div>
                <div>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={
                      selection.size === 0 || !hasBatchInput || batchGeometry === 'invalid' || actions.isPatching
                    }
                    onClick={applyBatch}
                  >
                    {actions.isPatching ? t`Saving…` : t`Apply and save to drafts`}
                  </button>
                </div>
              </div>
            )}
          </section>
          <ApiErrorAlert error={editing ? null : actions.error} />
        </div>
      </Dialog>
      {editing && (
        <TenderLocationEditDialog
          key={editing._id.toHexString()}
          draft={editing}
          busy={actions.isPatching}
          error={actions.error}
          onClose={() => setEditing(undefined)}
          onSave={(updated) =>
            actions.patchJobDraftLocations(job.jobId, [updated]).then(
              () => setEditing(undefined),
              () => undefined,
            )
          }
        />
      )}
    </>
  );
}
