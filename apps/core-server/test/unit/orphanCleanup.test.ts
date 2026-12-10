import { expect, it } from 'vitest';

import { cleanupCutoff } from '../../src/providers/OrphanAccountCleanupService';

it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE])(
  'refuses a cleanup age that cannot protect recent accounts: %s',
  (hours) => {
    expect(() => cleanupCutoff(hours)).toThrow('Minimum account age');
  },
);
