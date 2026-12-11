import { useLingui } from '@lingui/react/macro';
import { z } from 'zod';

import { TextField } from './Field';

/** Split comma-, semicolon- or space-separated addresses; `invalid` lists the ones the API would reject. */
export function parseEmails(text: string) {
  const emails = [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
  return { emails, invalid: emails.filter((email) => !z.email().safeParse(email).success) };
}

/**
 * Mail recipients typed as a list of addresses. The dashboard picks contact records instead; erp-ocr stores the
 * addresses themselves.
 */
export function EmailListField({
  label,
  value,
  onChange,
  showErrors,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  showErrors: boolean;
}) {
  const { t } = useLingui();
  const { invalid } = parseEmails(value);
  const invalidList = invalid.join(', ');
  return (
    <TextField
      label={label}
      value={value}
      onChange={onChange}
      placeholder="name@example.com, …"
      hint={t`Separate addresses with commas.`}
      error={showErrors && invalid.length ? t`Not a valid email address: ${invalidList}` : undefined}
    />
  );
}
