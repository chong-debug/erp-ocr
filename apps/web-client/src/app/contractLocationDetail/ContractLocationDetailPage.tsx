import { useLingui } from '@lingui/react/macro';
import { ObjectId } from 'bson';
import { useMemo, useState } from 'react';

import { DetailHeader, DetailStatus, DetailTabs, InfoCard, InfoGrid, InfoItem } from '../../components/Detail';
import { LocationMapCards } from '../../components/LocationMapCards';
import { PageShell } from '../../components/PageShell';
import { useContractualLocation } from '../../hooks/fetch/use-contractual-locations';
import { useBack } from '../../hooks/use-back';

/**
 * The dashboard's 合約地點詳情 (`ContractLocationDetailPage`), display-only: the contractual location's details tab
 * with its basic information, address, further information, coordinates and map. Mail recipients and teams are saferp
 * contact and team records erp-ocr does not have, and the settings tab only changes data, so neither is shown.
 */
export function ContractLocationDetailPage({
  contractId,
  contractualLocationId,
}: {
  contractId: string;
  contractualLocationId: string;
}) {
  const { t } = useLingui();
  const { location, loading, error, refetch } = useContractualLocation(contractualLocationId);
  const fallback = useMemo(
    () => ({ to: '/contracts/$contractId/contractual-locations', params: { contractId } }) as const,
    [contractId],
  );
  const back = useBack(fallback);
  const [tab, setTab] = useState<'details'>('details');
  const valid = ObjectId.isValid(contractualLocationId);

  return (
    <PageShell
      title={t`Contractual location details`}
      description={location ? t`Contractual location information` : undefined}
      onBack={back}
    >
      {!location ? (
        <DetailStatus
          loading={valid && loading}
          error={error}
          notFound={t`Contractual location not found`}
          onBack={back}
          onRetry={() => void refetch()}
        />
      ) : (
        <DetailTabs
          header={
            <DetailHeader
              title={location.contractualName || t`Unnamed contractual location`}
              lines={[location.contractualCode]}
            />
          }
          primary={{ id: 'details', label: t`Location information` }}
          tab={tab}
          onTabChange={setTab}
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="flex flex-col gap-6 lg:col-span-2">
              <InfoCard title={t`Basic information`} icon="i-tabler-info-circle">
                <InfoGrid>
                  <InfoItem label={t`Contract Code`} value={location.contractualCode} />
                  <InfoItem label={t`Contract Name`} value={location.contractualName} />
                </InfoGrid>
              </InfoCard>
              <InfoCard title={t`Address information`} icon="i-tabler-map-pin" iconColor="text-success">
                <InfoGrid columns={1}>
                  <InfoItem label={t`Region`} value={location.region} />
                </InfoGrid>
                <div className="mt-4 flex flex-col gap-4">
                  <div>
                    <h4 className="m-0 mb-2 text-md font-600">{t`Location Name`}</h4>
                    <InfoGrid columns={3}>
                      <InfoItem value={location.address.address1} />
                      <InfoItem value={location.address.address2} />
                      <InfoItem value={location.address.address3} />
                    </InfoGrid>
                  </div>
                  <div className="border-t border-border pt-4">
                    <h4 className="m-0 mb-2 text-md font-600">{t`Location Name (Chinese)`}</h4>
                    <InfoGrid columns={3}>
                      <InfoItem value={location.address.chiAddress1} />
                      <InfoItem value={location.address.chiAddress2} />
                      <InfoItem value={location.address.chiAddress3} />
                    </InfoGrid>
                  </div>
                </div>
              </InfoCard>
              <InfoCard title={t`Further information`} icon="i-tabler-list-details">
                <InfoGrid>
                  <InfoItem label={t`Division`} value={location.department} />
                  <InfoItem label={t`Region`} value={location.region} />
                  {location.geometry && (
                    <>
                      <InfoItem label={t`Longitude`} value={location.geometry.coordinates[0]?.toFixed(6)} />
                      <InfoItem label={t`Latitude`} value={location.geometry.coordinates[1]?.toFixed(6)} />
                    </>
                  )}
                </InfoGrid>
              </InfoCard>
            </div>
            <div className="flex flex-col gap-6">
              <LocationMapCards geometry={location.geometry} />
            </div>
          </div>
        </DetailTabs>
      )}
    </PageShell>
  );
}
