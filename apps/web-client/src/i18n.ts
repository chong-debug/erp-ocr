import { i18n, type Messages } from '@lingui/core';
import { useLingui } from '@lingui/react';

export type Locale = 'en' | 'zh';

const catalogs = import.meta.glob<{ messages: Messages }>('../locales/**/*.po', { eager: true });
for (const locale of ['en', 'zh'] as const) {
  const messages: Messages = {};
  for (const path of Object.keys(catalogs).sort((a, b) => a.localeCompare(b))) {
    if (path.startsWith(`../locales/${locale}/`)) Object.assign(messages, catalogs[path].messages);
  }
  i18n.load(locale, messages);
}

/** Persistence belongs to the ui store; this only touches Lingui and HTML. */
export function activate(locale: Locale) {
  i18n.activate(locale);
  document.documentElement.lang = locale === 'zh' ? 'zh-HK' : 'en-GB';
}

export function useLocale(): Locale {
  return useLingui().i18n.locale as Locale;
}

export { i18n };
