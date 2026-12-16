import { describe, expect, it } from 'vitest';

import { emailsIn } from '../../src/tender/emails';

describe('emailsIn', () => {
  it('return the unique valid addresses in a printed cell', () => {
    expect(emailsIn('kc@example.com; Ops <ops@example.com>, kc@example.com', 'Recipients')).toEqual({
      emails: ['kc@example.com', 'ops@example.com'],
      warnings: [],
    });
  });

  it('warn when the cell holds no address', () => {
    expect(emailsIn('Depot office', 'CC')).toEqual({
      emails: [],
      warnings: ['CC printed without an email address: Depot office'],
    });
  });

  it('return nothing for an empty cell', () => {
    expect(emailsIn(undefined, 'CC')).toEqual({ emails: [], warnings: [] });
  });
});
