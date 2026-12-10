import { serializable } from '@jig-software/trest-core';
import { z } from 'zod';

export const SortSpec = <const TFields extends readonly [string, ...string[]]>(fields: TFields) => {
  const field = z.enum(fields);
  const direction = z.union([z.literal(1), z.literal(-1)]);
  const entries = z
    .array(z.tuple([field, direction]))
    .min(1)
    .refine((spec) => new Set(spec.map(([key]) => key)).size === spec.length, 'Sort fields must be unique.');

  return serializable(entries, {
    forward: (spec) => spec.map(([key, order]) => `${order === -1 ? '-' : ''}${key}`).join(','),
    backward: (value) =>
      value.split(',').map((part) => {
        const descending = part.startsWith('-');
        const key = descending ? part.slice(1) : part;
        if (!key || key.startsWith('-')) throw new Error('Invalid sort field.');
        return [key, descending ? -1 : 1] as const;
      }),
  });
};
