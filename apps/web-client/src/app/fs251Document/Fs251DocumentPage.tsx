import type { ContractualLocation, Fs251RecordResult } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { DataTable } from '../../components/DataTable';
import { inputClass, TextField } from '../../components/Field';
import { Card, PageShell } from '../../components/PageShell';
import { AdvancedSearchActions, SearchArea } from '../../components/SearchArea';
import { Muted } from '../../components/Section';
import { useContractualLocations } from '../../hooks/fetch/use-contractual-locations';
import { useFs251Records } from '../../hooks/fetch/use-fs251';
import { useServiceContract } from '../../hooks/fetch/use-service-contracts';
import { fs251ExportUrl } from '../../lib/core-server/client';
import { useFs251CertificateColumns } from './columns';
import { certificateRows, type Fs251CertificateFilter, filterCertificateRows } from './rows';

const PER_PAGE = 20;

/** The quick search: certificate number and location name, searched together. */
function BaseSearch({ onSearch }: { onSearch: (filter: Fs251CertificateFilter) => void }) {
  const { t } = useLingui();
  const [certificateNo, setCertificateNo] = useState('');
  const [locationName, setLocationName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch({ certificateNo: certificateNo.trim() || undefined, locationName: locationName.trim() || undefined });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 md:flex-row">
      <input
        type="search"
        className={inputClass}
        value={certificateNo}
        placeholder={t`Certificate number…`}
        aria-label={t`Certificate number`}
        onChange={(event) => setCertificateNo(event.target.value)}
      />
      <input
        type="search"
        className={inputClass}
        value={locationName}
        placeholder={t`Location name…`}
        aria-label={t`Location name`}
        onChange={(event) => setLocationName(event.target.value)}
      />
      <button type="submit" className={buttonClass}>
        {t`Search`}
      </button>
    </form>
  );
}

/** The advanced search: contractual code and the dashboard's legacy switch. */
function AdvancedSearch({ onSearch }: { onSearch: (filter: Fs251CertificateFilter) => void }) {
  const { t } = useLingui();
  const [contractualCode, setContractualCode] = useState('');
  const [predecessorOnly, setPredecessorOnly] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch({ contractualCode: contractualCode.trim() || undefined, predecessorOnly: predecessorOnly || undefined });
  };
  return (
    <form onSubmit={submit}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <TextField label={t`Contractual code`} value={contractualCode} onChange={setContractualCode} />
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            checked={predecessorOnly}
            onChange={(event) => setPredecessorOnly(event.target.checked)}
          />
          {t`Legacy data only`}
        </label>
      </div>
      <AdvancedSearchActions
        onClear={() => {
          setContractualCode('');
          setPredecessorOnly(false);
          onSearch({});
        }}
      />
    </form>
  );
}

function CertificateTable({
  contractId,
  records,
  locations,
  confirmed,
}: {
  contractId: string;
  records: readonly Fs251RecordResult[];
  locations: readonly ContractualLocation[];
  confirmed: boolean;
}) {
  const { t } = useLingui();
  const columns = useFs251CertificateColumns();
  const [filter, setFilter] = useState<Fs251CertificateFilter>({});
  const [page, setPage] = useState(1);
  const rows = filterCertificateRows(certificateRows(records, locations), filter);
  const pageCount = Math.ceil(rows.length / PER_PAGE);
  // A refresh can shrink the list below the current page.
  const shown = Math.min(page, Math.max(pageCount, 1));
  const search = (next: Fs251CertificateFilter) => {
    setFilter(next);
    setPage(1);
  };
  return (
    <>
      <SearchArea baseSearch={<BaseSearch onSearch={search} />}>
        <AdvancedSearch onSearch={search} />
      </SearchArea>
      <DataTable
        maxHeight="max-h-[70vh]"
        columns={columns}
        rows={rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE)}
        rowKey={({ record }) => record._id.toHexString()}
        columnToggle
        total={t`${rows.length} certificate(s)`}
        toolbar={
          <a className={`${buttonClass} no-underline`} href={fs251ExportUrl(contractId)} download>
            {t`Export JSON`}
          </a>
        }
        empty={t`No FS251 certificates found.`}
        paging={{ page: shown, pageCount, onPageChange: setPage }}
      />
      {!confirmed && (
        <div className="mt-3">
          <Muted>{t`Contractual locations are filled in after the tender location list is confirmed.`}</Muted>
        </div>
      )}
    </>
  );
}

function Fs251Certificates({ contractId, confirmed }: { contractId: string; confirmed: boolean }) {
  const { t } = useLingui();
  const { records, loading, error } = useFs251Records(contractId);
  const locations = useContractualLocations(contractId);
  if (error || locations.error) return <ApiErrorAlert error={error ?? locations.error} />;
  if (loading || locations.loading) return <Muted>{t`Loading…`}</Muted>;
  if (!records?.length)
    return (
      <Muted>
        {t`No FS251 certificates yet.`}{' '}
        <Link to="/contracts/$contractId/fs251" params={{ contractId }} className="text-accent">
          {t`Upload FS251 files`}
        </Link>
      </Muted>
    );
  return (
    <CertificateTable
      contractId={contractId}
      records={records}
      locations={locations.locations ?? []}
      confirmed={confirmed}
    />
  );
}

/**
 * FS251 certificates, after the dashboard's `Fs251DocumentPage` (文件 → FS251). Each row is an FS251 record, which
 * stands in for the dashboard's certificate attachment until certificates are filed under sites.
 */
export function Fs251DocumentPage({ contractId }: { contractId: string }) {
  const { t } = useLingui();
  const { serviceContract } = useServiceContract(contractId);
  return (
    <PageShell title={t`FS251`} description={t`FS251 certificates of this contract's locations.`}>
      <Card>
        {serviceContract ? (
          <Fs251Certificates contractId={contractId} confirmed={Boolean(serviceContract.locationsConfirmedAt)} />
        ) : (
          <Muted>{t`Loading…`}</Muted>
        )}
      </Card>
    </PageShell>
  );
}
