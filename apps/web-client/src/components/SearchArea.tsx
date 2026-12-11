import { useLingui } from '@lingui/react/macro';
import { type FormEvent, type ReactNode, useState } from 'react';

import { buttonClass } from './buttonStyles';
import { inputClass } from './Field';

/** A quick search with an advanced search that opens below it, like the dashboard's `SearchArea`. */
export function SearchArea({ baseSearch, children }: { baseSearch: ReactNode; children?: ReactNode }) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mb-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-4">
        <div className="min-w-0 md:flex-1">{baseSearch}</div>
        {children && (
          <button
            type="button"
            className={`${buttonClass} self-end md:self-auto`}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t`Hide advanced search` : t`Show advanced search`}
          </button>
        )}
      </div>
      {children && expanded && (
        <div className="mt-2 rounded-md border border-dashed border-border bg-bg-subtle p-3">{children}</div>
      )}
    </div>
  );
}

/** The quick search box with its search and clear buttons. */
export function KeywordSearch({
  value,
  placeholder,
  onSearch,
  disabled,
}: {
  value: string;
  placeholder: string;
  onSearch: (keyword: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const [keyword, setKeyword] = useState(value);
  const [shown, setShown] = useState(value);
  // Follow resets from outside, such as an advanced search clearing the keyword.
  if (value !== shown) {
    setShown(value);
    setKeyword(value);
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(keyword.trim());
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
      <input
        type="search"
        className={inputClass}
        value={keyword}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setKeyword(event.target.value)}
      />
      <div className="flex gap-2">
        {value && (
          <button
            type="button"
            className={buttonClass}
            disabled={disabled}
            onClick={() => {
              setKeyword('');
              onSearch('');
            }}
          >
            {t`Clear`}
          </button>
        )}
        <button type="submit" className={buttonClass} disabled={disabled}>
          {t`Search`}
        </button>
      </div>
    </form>
  );
}

/** Clear and search buttons closing an advanced search form. */
export function AdvancedSearchActions({ onClear, disabled }: { onClear: () => void; disabled?: boolean }) {
  const { t } = useLingui();
  return (
    <div className="mt-3 flex justify-end gap-2">
      <button type="button" className={buttonClass} disabled={disabled} onClick={onClear}>
        {t`Clear`}
      </button>
      <button type="submit" className={buttonClass} disabled={disabled}>
        {t`Search`}
      </button>
    </div>
  );
}
