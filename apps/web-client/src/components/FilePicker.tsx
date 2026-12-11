import { useLingui } from '@lingui/react/macro';

/** Selected-file picker matching the dashboard upload panels. */
export function FilePicker({
  id,
  label,
  accept,
  multiple,
  files,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  accept: string;
  multiple?: boolean;
  files: File[];
  disabled?: boolean;
  onChange: (files: File[]) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-2 block text-sm font-500">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => onChange(Array.from(event.target.files ?? []))}
        className="block w-full text-sm text-fg-muted file:mr-4 file:rounded-md file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-sm file:font-500 file:text-accent file:cursor-pointer disabled:opacity-50"
      />
      {files.length > 0 && (
        <div className="mt-3 rounded-md border border-border bg-bg-subtle p-3">
          <p className="m-0 text-sm font-500">{t`${files.length} file(s) selected`}</p>
          <ul className="mb-0 ml-4 mt-1 list-disc pl-2">
            {files.map((file) => (
              <li key={`${file.name}-${file.size}`} className="text-xs text-fg-muted">
                {file.name} ({(file.size / 1024).toFixed(1)} KB)
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
