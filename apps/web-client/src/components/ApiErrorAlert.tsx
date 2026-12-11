import { ApiErrorMessage } from './ApiErrorMessage';

/** A core API failure shown as an alert box; renders nothing without an error. */
export function ApiErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-danger">
      <ApiErrorMessage error={error} />
    </div>
  );
}
