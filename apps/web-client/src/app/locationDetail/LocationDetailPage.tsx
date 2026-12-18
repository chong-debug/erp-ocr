import { useLingui } from '@lingui/react/macro';
import type { NavigateOptions } from '@tanstack/react-router';
import { ObjectId } from 'bson';
import { useState } from 'react';

import {
  DetailHeader,
  DetailStatus,
  DetailTabs,
  formatDay,
  formatDayTime,
  InfoCard,
  InfoGrid,
  InfoItem,
} from '../../components/Detail';
import { LocationMapCards } from '../../components/LocationMapCards';
import { PageShell } from '../../components/PageShell';
import { useLocation } from '../../hooks/fetch/use-locations';
import { useBack } from '../../hooks/use-back';
import { useLocationFieldLabels } from '../location/columns';
import { Fs251Tab } from './Fs251Tab';

type Tab = 'details' | 'certificates';

/**
 * The dashboard's 地點詳情 (`LocationDetailPage`), display-only: the site's details tab (address, location information,
 * coordinates and map, system information) and its FS251 tab. Contacts, organizations, teams, opening and closing
 * times, report copies and related tasks have no data in erp-ocr, and the settings tab only changes data, so they
 * are not shown. `fallback` is the list the page belongs to, for a page opened in a new tab.
 */
export function LocationDetailPage({ locationId, fallback }: { locationId: string; fallback: NavigateOptions }) {
  const { t } = useLingui();
  const labels = useLocationFieldLabels();
  const { location, loading, error, refetch } = useLocation(locationId);
  const back = useBack(fallback);
  const [tab, setTab] = useState<Tab>('details');
  const valid = ObjectId.isValid(locationId);
  const frequencies = { Quarterly: labels.quarterly, Annually: labels.annually } as const;

  return (
    <PageShell
      title={t`Location details`}
      description={location ? t`Location information and its FS251 certificates` : undefined}
      onBack={back}
    >
      {!location ? (
        <DetailStatus
          loading={valid && loading}
          error={error}
          notFound={t`Location not found`}
          onBack={back}
          onRetry={() => void refetch()}
        />
      ) : (
        <DetailTabs<Tab>
          header={
            <DetailHeader
              title={location.name || t`Unnamed location`}
              aside={location.type}
              lines={[location.contractualCode, location.contractualName].filter((line) => !!line)}
            />
          }
          primary={{ id: 'details', label: t`Location information` }}
          secondary={[{ id: 'certificates', label: t`FS251 information`, icon: 'i-tabler-certificate' }]}
          tab={tab}
          onTabChange={setTab}
        >
          {tab === 'details' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="flex flex-col gap-6 lg:col-span-2">
                <InfoCard title={t`Address information`} icon="i-tabler-map-pin" iconColor="text-success">
                  <div className="flex flex-col gap-4">
                    <div>
                      <h4 className="m-0 mb-2 text-md font-600">{labels.address1}</h4>
                      <InfoGrid columns={3}>
                        <InfoItem value={location.address.address1} />
                        <InfoItem value={location.address.address2} />
                        <InfoItem value={location.address.address3} />
                      </InfoGrid>
                    </div>
                    <div className="border-t border-border pt-4">
                      <h4 className="m-0 mb-2 text-md font-600">{labels.chiAddress1}</h4>
                      <InfoGrid columns={3}>
                        <InfoItem value={location.address.chiAddress1} />
                        <InfoItem value={location.address.chiAddress2} />
                        <InfoItem value={location.address.chiAddress3} />
                      </InfoGrid>
                    </div>
                  </div>
                </InfoCard>
                <InfoCard title={t`Location information`} icon="i-tabler-building" iconColor="text-pink">
                  <h4 className="m-0 mb-2 flex items-center gap-2 text-md font-600">
                    <span className="i-tabler-clipboard-check block text-accent" aria-hidden />
                    {t`Inspection information`}
                  </h4>
                  <InfoGrid>
                    <InfoItem
                      label={labels.inspectionFrequency}
                      value={location.inspectionFrequency && frequencies[location.inspectionFrequency]}
                    />
                    <InfoItem
                      label={t`Inspection system codes`}
                      value={location.inspectionSystemCode.length ? location.inspectionSystemCode.join(', ') : null}
                    />
                  </InfoGrid>
                  <div className="mt-4 rounded-md bg-bg-subtle px-3 py-2 text-sm">
                    <span className="text-fg-muted">{labels.fs251DeadlineAt}：</span>
                    <span className="ml-1 font-500">{formatDay(location.fs251DeadlineAt) ?? t`Not set`}</span>
                  </div>
                  <h4 className="m-0 mb-2 mt-5 flex items-center gap-2 text-md font-600">
                    <span className="i-tabler-building-community block text-accent" aria-hidden />
                    {t`Organization information`}
                  </h4>
                  <InfoGrid>
                    <InfoItem label={labels.division} value={location.division} />
                    <InfoItem label={labels.region} value={location.region} />
                  </InfoGrid>
                </InfoCard>
                <LocationMapCards geometry={location.geometry} />
              </div>
              <div className="flex flex-col gap-6">
                <InfoCard title={t`System information`} icon="i-tabler-info-circle">
                  <InfoGrid columns={1}>
                    <InfoItem label={t`Created`} value={formatDayTime(location.createdAt)} />
                    <InfoItem label={t`Updated`} value={formatDayTime(location.updatedAt)} />
                  </InfoGrid>
                </InfoCard>
              </div>
            </div>
          ) : (
            <Fs251Tab locationId={locationId} />
          )}
        </DetailTabs>
      )}
    </PageShell>
  );
}
