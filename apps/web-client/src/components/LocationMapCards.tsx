import type { Geometry } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { buttonClass } from './buttonStyles';
import { InfoCard, InfoGrid, InfoItem } from './Detail';

/**
 * The dashboard's `GeoCoordinatesCard` (read-only) and 地圖位置 card for a location's point: longitude and latitude,
 * then the embedded Google map with a link to open it. The map is shown only when there is a point.
 */
export function LocationMapCards({ geometry }: { geometry: Geometry | null | undefined }) {
  const { t } = useLingui();
  const [lng, lat] = geometry?.coordinates ?? [];
  const point = lng !== undefined && lat !== undefined;
  return (
    <>
      <InfoCard title={t`Coordinates`} icon="i-tabler-world-latitude">
        <InfoGrid>
          <InfoItem label={t`Longitude`} value={point ? lng.toFixed(6) : null} />
          <InfoItem label={t`Latitude`} value={point ? lat.toFixed(6) : null} />
        </InfoGrid>
      </InfoCard>
      {point && (
        <InfoCard title={t`Map location`} icon="i-tabler-map-2" iconColor="text-danger">
          <iframe
            src={`https://maps.google.com/maps?q=${lat},${lng}&z=15&output=embed`}
            title={t`Location map`}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="block h-64 w-full rounded-md border-0"
          />
          <a
            href={`https://www.google.com/maps?q=${lat},${lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`${buttonClass} mt-3 inline-flex items-center gap-2 no-underline`}
          >
            <span className="i-tabler-external-link block" aria-hidden />
            {t`Open in Google Maps`}
          </a>
        </InfoCard>
      )}
    </>
  );
}
