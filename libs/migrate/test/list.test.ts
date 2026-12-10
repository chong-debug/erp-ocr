import { describe, expect, it } from 'vitest';

import { migrationsOf } from '../src';

const up = async () => ({ changed: {}, notes: [] });

describe('migrationsOf', () => {
  it('names each migration of the list', () => {
    expect(migrationsOf({ '0001-2026-10-22': { up }, '0002-2026-10-30': { up, transaction: false } })).toEqual([
      { name: '0001-2026-10-22', up },
      { name: '0002-2026-10-30', up, transaction: false },
    ]);
  });

  it("refuses a name that is not a migration's", () => {
    expect(() => migrationsOf({ helpers: { up } })).toThrow("helpers: not a migration's name");
  });
});
