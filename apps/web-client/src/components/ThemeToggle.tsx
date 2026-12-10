import { useLingui } from '@lingui/react/macro';
import { useAtom } from 'jotai';

import { themeAtom } from '../stores/ui';

export function ThemeToggle() {
  const { t } = useLingui();
  const [theme, setTheme] = useAtom(themeAtom);
  const next = theme === 'dark' ? 'light' : 'dark';
  const nextLabel = next === 'light' ? t({ message: 'Light', context: 'theme appearance' }) : t`Dark`;

  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      // Names the destination, not the control: "Switch theme" alone leaves a
      // screen reader user guessing which way it goes.
      aria-label={`${t`Switch theme`} — ${nextLabel}`}
      title={t`Switch theme`}
      className="w-[30px] h-[30px] flex-none grid place-items-center rounded-pill border border-border cursor-pointer text-fg-muted duration-instant ease-out hover:text-fg hover:bg-bg-hover bg-bg-subtle"
    >
      <span className={theme === 'dark' ? 'i-tabler-sun' : 'i-tabler-moon'} aria-hidden />
    </button>
  );
}
