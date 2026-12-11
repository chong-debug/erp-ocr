import type { InspectionFrequency, Location, OpeningPeriod } from '@erp-ocr/schema';
import { useLingui } from '@lingui/react/macro';

import { useAddressLabels } from '../../components/AddressFields';
import type { DataTableColumn } from '../../components/DataTable';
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

/** "Mon 09:00–18:00, Tue 09:00–18:00", as the dashboard's opening-period cell. */
function formatOpeningPeriods(periods: readonly OpeningPeriod[], weekdays: readonly string[]) {
  return periods
    .map((period) => `${weekdays[(period.dayOfWeek - 1) % 7]} ${toHHMM(period.from)}–${toHHMM(period.to)}`)
    .join(', ');
}

/**
 * Location overview columns in the dashboard's `createLocationColumns` order. Certificates, report copies and
 * service requests have no data in erp-ocr yet, so their columns stay empty.
 */
export function useLocationColumns(): DataTableColumn<Location>[] {
  const { t } = useLingui();
  const labels = useAddressLabels();
  const weekdays = useWeekdayNames();
  const frequencies = useInspectionFrequencyLabels();
  const text = (value: string | null | undefined) => value || '—';
  const notAvailable = () => <span className="text-fg-muted">—</span>;
  return [
    { id: 'name', header: t`Location name`, cell: (l) => text(l.name), className: 'font-500', sortable: true },
    { id: 'address1', header: labels.address1, cell: (l) => text(l.address.address1) },
    { id: 'address2', header: labels.address2, cell: (l) => text(l.address.address2) },
    { id: 'address3', header: labels.address3, cell: (l) => text(l.address.address3) },
    { id: 'chiAddress1', header: labels.chiAddress1, cell: (l) => text(l.address.chiAddress1) },
    { id: 'type', header: t`Location type`, cell: (l) => text(l.type), sortable: true },
    {
      id: 'fs251DeadlineAt',
      header: t`FS251 expiry date`,
      cell: (l) => <Fs251DeadlineAtCell deadline={l.fs251DeadlineAt} />,
      className: 'whitespace-nowrap',
      sortable: true,
    },
    { id: 'certificates', header: t`Certificates`, cell: notAvailable },
    { id: 'reportCopies', header: t`Report copies`, cell: notAvailable },
    { id: 'previousServiceRequest', header: t`Previous quarter inspection`, cell: notAvailable },
    { id: 'currentServiceRequest', header: t`Current quarter inspection`, cell: notAvailable },
    { id: 'nextServiceRequest', header: t`Next quarter inspection`, cell: notAvailable },
    { id: 'contractualName', header: t`Contractual name`, cell: (l) => text(l.contractualName), sortable: true },
    {
      id: 'contractualCode',
      header: t`Contractual code`,
      cell: (l) => text(l.contractualCode),
      className: 'whitespace-nowrap',
      sortable: true,
    },
    { id: 'organization', header: t`Organization`, cell: (l) => text(l.organization), sortable: true },
    { id: 'division', header: t`Division`, cell: (l) => text(l.division), sortable: true },
    { id: 'region', header: t`Region`, cell: (l) => text(l.region), sortable: true },
    {
      id: 'inspectionFrequency',
      header: t`Inspection frequency`,
      cell: (l) => (l.inspectionFrequency ? frequencies[l.inspectionFrequency] : '—'),
      className: 'whitespace-nowrap',
      sortable: true,
    },
    {
      id: 'normalOpeningPeriods',
      header: t`Opening hours`,
      cell: (l) => text(formatOpeningPeriods(l.normalOpeningPeriods, weekdays)),
    },
    { id: 'remarks', header: t`Remarks`, cell: (l) => text(l.remarks) },
  ];
}
