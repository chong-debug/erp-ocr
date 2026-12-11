import { useLocale } from '../i18n';

/** Format an ISO date in the current language. */
export function useFormatDate() {
  const locale = useLocale();
  return (value: string | null | undefined) =>
    value ? new Date(value).toLocaleString(locale === 'zh' ? 'zh-HK' : 'en-GB') : '—';
}
