import type { ServiceContract } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass } from '../../components/buttonStyles';
import { DataTable } from '../../components/DataTable';
import { Card, PageShell } from '../../components/PageShell';
import { StatusPill } from '../../components/StatusPill';
import { useServiceContracts } from '../../hooks/fetch/use-service-contracts';
import { useFormatDate } from '../../hooks/use-format-date';
import { CreateContractForm } from './CreateContractForm';

/** Service contracts to open, and a form to add one. */
export function ContractListPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const formatDate = useFormatDate();
  const { serviceContracts, loading, error } = useServiceContracts();
  const [creating, setCreating] = useState(false);
  const open = (contractId: string) => void navigate({ to: '/contracts/$contractId', params: { contractId } });

  return (
    <PageShell
      title={t`Contracts`}
      description={t`Open a contract to manage its locations, tender and FS251 documents.`}
      actions={
        !creating && (
          <button type="button" className={buttonClass} onClick={() => setCreating(true)}>
            {t`New contract`}
          </button>
        )
      }
    >
      {creating && (
        <Card>
          <CreateContractForm onCreated={open} onCancel={() => setCreating(false)} />
        </Card>
      )}
      <Card>
        {error ? (
          <ApiErrorAlert error={error} />
        ) : (
          <DataTable<ServiceContract>
            maxHeight="max-h-[70vh]"
            loading={loading}
            rows={serviceContracts}
            rowKey={(contract) => contract._id.toHexString()}
            empty={t`No contracts yet. Create one to start.`}
            columns={[
              {
                id: 'jobNumber',
                header: t`Job number`,
                cell: (contract) => (
                  <Link
                    to="/contracts/$contractId"
                    params={{ contractId: contract._id.toHexString() }}
                    className="font-500 text-accent"
                  >
                    {contract.jobNumber}
                  </Link>
                ),
                className: 'whitespace-nowrap',
              },
              { id: 'name', header: t`Contract name`, cell: (contract) => contract.name },
              {
                id: 'locations',
                header: t`Location list`,
                cell: (contract) => (
                  <StatusPill status={contract.locationsConfirmedAt ? 'confirmed' : 'not_confirmed'} />
                ),
              },
              {
                id: 'createdAt',
                header: t`Created`,
                cell: (contract) => formatDate(contract.createdAt.toISOString()),
                className: 'whitespace-nowrap text-fg-muted',
              },
            ]}
          />
        )}
      </Card>
    </PageShell>
  );
}
