import type { ReactNode } from 'react';

export const inputClass =
  'w-full rounded-md border border-border bg-surface px-3 py-2 text-md text-fg disabled:opacity-50 aria-[invalid=true]:border-danger';

/** A labelled control with an optional hint or error below it, the counterpart of the dashboard's form items. */
function FieldFrame({
  label,
  required,
  error,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="font-500">
        {label}
        {required && <span className="ml-0.5 text-danger">*</span>}
      </span>
      {children}
      {error ? (
        <span className="text-xs text-danger">{error}</span>
      ) : (
        hint && <span className="text-xs text-fg-muted">{hint}</span>
      )}
    </label>
  );
}

export function TextField({
  label,
  value,
  onChange,
  required,
  error,
  hint,
  placeholder,
  type = 'text',
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  error?: string;
  hint?: string;
  placeholder?: string;
  type?: 'text' | 'search' | 'date' | 'number' | 'time';
  disabled?: boolean;
}) {
  return (
    <FieldFrame label={label} required={required} error={error} hint={hint}>
      <input
        type={type}
        className={inputClass}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldFrame>
  );
}

/** A select whose value is typed by its options, so callers receive the option's own type. */
export function SelectField<TValue extends string>({
  label,
  value,
  onChange,
  options,
  required,
  error,
  disabled,
}: {
  label: string;
  value: TValue;
  onChange: (value: TValue) => void;
  options: readonly { value: TValue; label: string }[];
  required?: boolean;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <FieldFrame label={label} required={required} error={error}>
      <select
        className={inputClass}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          const option = options.find((candidate) => candidate.value === event.target.value);
          if (option) onChange(option.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}

/** A value people cannot edit, shown where its field would be. */
export function ReadOnlyField({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="font-500">{label}</span>
      <p className="m-0 rounded-md border border-border bg-bg-subtle px-3 py-2 text-fg-muted">{value}</p>
      {hint && <span className="text-xs text-fg-muted">{hint}</span>}
    </div>
  );
}
