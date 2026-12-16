import { z } from 'zod';

const EMAIL_CANDIDATE = /[^\s,;:<>()[\]"']+@[^\s,;:<>()[\]"']+/g;

/** The valid email addresses in a printed Recipients or CC cell, with a warning for text that holds none. */
export function emailsIn(text: string | undefined, column: string): { emails: string[]; warnings: string[] } {
  if (!text) return { emails: [], warnings: [] };
  const emails = [
    ...new Set((text.match(EMAIL_CANDIDATE) ?? []).filter((candidate) => z.email().safeParse(candidate).success)),
  ];
  return { emails, warnings: emails.length ? [] : [`${column} printed without an email address: ${text}`] };
}
