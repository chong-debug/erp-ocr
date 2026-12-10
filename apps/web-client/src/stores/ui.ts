import type { Atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';

import { activate, type Locale } from '../i18n';
import { store } from './store';

export type Theme = 'light' | 'dark';

/** Theme lives on <html> so tokens.css can switch on it; the atom is the source. */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

// `getOnInit` reads localStorage when the atom is first read, so the first paint already has the saved value.
const persisted = <T>(key: string, initial: T) =>
  atomWithStorage<T>(`template-ui.${key}`, initial, undefined, { getOnInit: true });

export const themeAtom = persisted<Theme>(
  'theme',
  matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
);
export const localeAtom = persisted<Locale>('locale', 'en');

/** Theme and language take effect outside React (<html>, Lingui): apply them now and on every change. */
export function bindUi() {
  const follow = <T>(a: Atom<T>, apply: (value: T) => void) => {
    apply(store.get(a));
    store.sub(a, () => apply(store.get(a)));
  };
  follow(themeAtom, applyTheme);
  follow(localeAtom, activate);
}
