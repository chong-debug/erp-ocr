import { type ReactNode, useEffect, useRef } from 'react';

const WIDTHS = { md: 'w-[min(100vw-2rem,32rem)]', lg: 'w-[min(100vw-2rem,56rem)]', xl: 'w-[min(100vw-1rem,90rem)]' };

/**
 * A modal dialog on the native `<dialog>` element, the counterpart of the dashboard's dialogs. Escape and the
 * backdrop close it through `onClose`; the body scrolls between a fixed title and footer.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  footer,
  size = 'md',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof WIDTHS;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`${WIDTHS[size]} max-h-[calc(100dvh-2rem)] max-w-none overflow-hidden rounded-lg border border-border bg-surface p-0 text-fg shadow-md backdrop:bg-black/40`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <header className="flex-none border-b border-border px-5 py-4">
            <h2 className="m-0 text-lg font-600">{title}</h2>
            {description && <div className="mt-1 text-sm text-fg-muted">{description}</div>}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && (
            <footer className="flex flex-none justify-end gap-2 border-t border-border px-5 py-3">{footer}</footer>
          )}
        </div>
      )}
    </dialog>
  );
}
