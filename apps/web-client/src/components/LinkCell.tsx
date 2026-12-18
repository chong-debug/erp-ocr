import type { MouseEvent } from 'react';

/**
 * The dashboard's `LinkCell`: a link-styled button for a table cell, disabled when there is nowhere to go. A right
 * click calls the same handler, which opens the target in a new tab (`useNavigateForLinkEvent`).
 */
export function LinkCell({
  value,
  onClick,
}: {
  value?: string | null;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className="w-full max-w-full min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left font-500 text-accent hover:underline disabled:cursor-default disabled:text-fg disabled:no-underline"
      onClick={onClick}
      onContextMenu={onClick}
      disabled={!onClick}
    >
      <div className="w-full min-w-0 truncate font-500" title={value ?? undefined}>
        {value?.trim() ? value : '-'}
      </div>
    </button>
  );
}
