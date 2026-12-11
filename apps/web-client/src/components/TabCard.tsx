import type { ReactNode } from 'react';

/** A card with full-width tabs over one panel, the counterpart of the dashboard's upload-page `Tabs`. */
export function TabCard<TTab extends string>({
  tabs,
  tab,
  onTabChange,
  children,
}: {
  tabs: readonly { id: TTab; label: string }[];
  tab: TTab;
  onTabChange: (tab: TTab) => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface shadow-sm">
      <div role="tablist" className="flex border-b border-border">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => onTabChange(item.id)}
            className={`flex-1 cursor-pointer border-0 border-b-2 bg-transparent px-4 py-3 text-md font-500 ${
              tab === item.id ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="p-4">
        {children}
      </div>
    </div>
  );
}
