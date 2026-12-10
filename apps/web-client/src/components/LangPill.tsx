import { useAtom } from 'jotai';

import type { Locale } from '../i18n';
import { localeAtom } from '../stores/ui';

const LABELS = { en: 'EN', zh: '繁' } as const;

export function LangPill() {
  const [locale, setLocale] = useAtom(localeAtom);

  return (
    <div className="flex items-center border border-border rounded-pill p-[2px] bg-bg-subtle">
      {(['en', 'zh'] as const satisfies readonly Locale[]).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLocale(code)}
          aria-pressed={locale === code}
          className={`px-[11px] py-[5px] rounded-pill border-none cursor-pointer text-md leading-none whitespace-nowrap duration-instant ease-out ${
            locale === code
              ? 'bg-accent text-fg-on-accent font-500'
              : 'bg-transparent text-fg-muted font-400 hover:text-fg'
          }`}
        >
          {LABELS[code]}
        </button>
      ))}
    </div>
  );
}
