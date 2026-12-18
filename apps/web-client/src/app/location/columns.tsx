import type { LocationResponse } from '@erp-ocr/contract/core';
import type { InspectionFrequency, OpeningPeriod } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';
import type { MouseEvent } from 'react';

import type { DataTableColumn } from '../../components/DataTable';
import { LinkCell } from '../../components/LinkCell';
import { useLocale } from '../../i18n';

const DAY = 86_400_000;

/** The FS251 expiry date with its distance from today; red within a month, amber within three, as in the dashboard. */
function Fs251DeadlineAtCell({ deadline }: { deadline: Date | null | undefined }) {
  const locale = useLocale() === 'zh' ? 'zh-HK' : 'en-GB';
  if (!deadline) return '—';
  const days = Math.round((deadline.getTime() - Date.now()) / DAY);
  const distance =
    Math.abs(days) >= 60
      ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(days / 30), 'month')
      : new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
  const urgency = days <= 31 ? 'text-danger font-500' : days <= 92 ? 'text-warning font-500' : '';
  return (
    <span className={urgency}>
      {deadline.toLocaleDateString(locale)} ({distance})
    </span>
  );
}

const SHOWN_CERTIFICATES = 3;

/** The serial numbers of the FS251 certificates filed under a site, the first three and a count of the rest. */
function CertificatesCell({ attachments }: { attachments: LocationResponse['attachments'] }) {
  const { t } = useLingui();
  const certificates = attachments?.filter((attachment) => attachment.type === 'certificate') ?? [];
  if (!certificates.length) return <span className="text-fg-muted">—</span>;
  const more = certificates.length - SHOWN_CERTIFICATES;
  return (
    <span className="whitespace-nowrap">
      {certificates
        .slice(0, SHOWN_CERTIFICATES)
        .map((certificate) => certificate.code)
        .join(', ')}
      {more > 0 && <span className="text-fg-muted"> {t`+${more} more`}</span>}
    </span>
  );
}

const toHHMM = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Weekday names, Monday first, matching `OpeningPeriod.dayOfWeek` 1–7. */
export function useWeekdayNames() {
  const { t } = useLingui();
  return [t`Mon`, t`Tue`, t`Wed`, t`Thu`, t`Fri`, t`Sat`, t`Sun`];
}

export function useInspectionFrequencyLabels(): Record<InspectionFrequency, string> {
  const { t } = useLingui();
  return { Quarterly: t`Quarterly inspection`, Annually: t`Annual inspection` };
}

/**
 * The dashboard's location overview (總覽) labels, saferp `fieldLabels` `location.*` and `address.*` with the English
 * of its `app/location/translations.ts`. Shared by the overview's columns and search form.
 */
export function useLocationFieldLabels() {
  const { t } = useLingui();
  return {
    name: t({ message: 'Location Code', context: 'location overview' }),
    address1: t({ message: 'Location Name', context: 'location overview' }),
    address2: t({ message: 'Floor', context: 'location overview' }),
    address3: t({ message: 'Sub-location', context: 'location overview' }),
    chiAddress1: t({ message: 'Location Name (Chinese)', context: 'location overview' }),
    type: t({ message: 'Type', context: 'location overview' }),
    fs251DeadlineAt: t({ message: 'FS251 Deadline', context: 'location overview' }),
    certificates: t({ message: 'Certificates', context: 'location overview' }),
    reportCopies: t({ message: 'Report Copies', context: 'location overview' }),
    previousServiceRequest: t({ message: 'Previous Quarter Inspection', context: 'location overview' }),
    currentServiceRequest: t({ message: 'Current Quarter Inspection', context: 'location overview' }),
    nextServiceRequest: t({ message: 'Next Quarter Inspection', context: 'location overview' }),
    contractualName: t({ message: 'Contract Name', context: 'location overview' }),
    contractualCode: t({ message: 'Contract Code', context: 'location overview' }),
    organization: t({ message: 'Organization', context: 'location overview' }),
    division: t({ message: 'Division', context: 'location overview' }),
    region: t({ message: 'Region', context: 'location overview' }),
    inspectionFrequency: t({ message: 'Inspection Frequency', context: 'location overview' }),
    annually: t({ message: 'Annual Inspection', context: 'location overview' }),
    quarterly: t({ message: 'Quarterly Inspection', context: 'location overview' }),
    normalOpeningPeriods: t({ message: 'Opening Hours', context: 'location overview' }),
    remarks: t({ message: 'Remarks', context: 'location overview' }),
  };
}

/** "Mon 09:00–18:00, Tue 09:00–18:00", as the dashboard's opening-period cell. */
function formatOpeningPeriods(periods: readonly OpeningPeriod[], weekdays: readonly string[]) {
  return periods
    .map((period) => `${weekdays[(period.dayOfWeek - 1) % 7]} ${toHHMM(period.from)}–${toHHMM(period.to)}`)
    .join(', ');
}

/**
 * Location overview columns in the dashboard's `createLocationColumns` order. Certificates are the FS251 pages filed
 * under the site; report copies, service requests and organizations have no data in erp-ocr yet, so their columns
 * stay empty.
 */
export function useLocationColumns(
  onNavigate?: (location: LocationResponse, e: MouseEvent<HTMLButtonElement>) => void,
): DataTableColumn<LocationResponse>[] {
  const labels = useLocationFieldLabels();
  const weekdays = useWeekdayNames();
  const frequencies: Record<InspectionFrequency, string> = {
    Quarterly: labels.quarterly,
    Annually: labels.annually,
  };
  const text = (value: string | null | undefined) => value || '—';
  const notAvailable = () => <span className="text-fg-muted">—</span>;
  return [
    {
      id: 'name',
      header: labels.name,
      cell: (l) => <LinkCell value={l.name} onClick={onNavigate && ((e) => onNavigate(l, e))} />,
      sortable: true,
    },
    { id: 'address1', header: labels.address1, cell: (l) => text(l.address.address1) },
    { id: 'address2', header: labels.address2, cell: (l) => text(l.address.address2) },
    { id: 'address3', header: labels.address3, cell: (l) => text(l.address.address3) },
    { id: 'chiAddress1', header: labels.chiAddress1, cell: (l) => text(l.address.chiAddress1) },
    { id: 'type', header: labels.type, cell: (l) => text(l.type), sortable: true },
    {
      id: 'fs251DeadlineAt',
      header: labels.fs251DeadlineAt,
      cell: (l) => <Fs251DeadlineAtCell deadline={l.fs251DeadlineAt} />,
      className: 'whitespace-nowrap',
      sortable: true,
    },
    { id: 'certificates', header: labels.certificates, cell: (l) => <CertificatesCell attachments={l.attachments} /> },
    { id: 'reportCopies', header: labels.reportCopies, cell: notAvailable },
    { id: 'previousServiceRequest', header: labels.previousServiceRequest, cell: notAvailable },
    { id: 'currentServiceRequest', header: labels.currentServiceRequest, cell: notAvailable },
    { id: 'nextServiceRequest', header: labels.nextServiceRequest, cell: notAvailable },
    { id: 'contractualName', header: labels.contractualName, cell: (l) => text(l.contractualName), sortable: true },
    {
      id: 'contractualCode',
      header: labels.contractualCode,
      cell: (l) => text(l.contractualCode),
      className: 'whitespace-nowrap',
      sortable: true,
    },
    // saferp shows the organization record's name; erp-ocr has no organization records yet.
    { id: 'organization', header: labels.organization, cell: notAvailable },
    { id: 'division', header: labels.division, cell: (l) => text(l.division), sortable: true },
    { id: 'region', header: labels.region, cell: (l) => text(l.region), sortable: true },
    {
      id: 'inspectionFrequency',
      header: labels.inspectionFrequency,
      cell: (l) => (l.inspectionFrequency ? frequencies[l.inspectionFrequency] : '—'),
      className: 'whitespace-nowrap',
      sortable: true,
    },
    {
      id: 'normalOpeningPeriods',
      header: labels.normalOpeningPeriods,
      cell: (l) => text(formatOpeningPeriods(l.normalOpeningPeriods, weekdays)),
    },
    { id: 'remarks', header: labels.remarks, cell: (l) => text(l.remarks) },
  ];
}
