import { z } from 'zod';

export interface ListQueryOptions {
  defaultLimit?: number;
  maxLimit?: number;
}

export const ListQuery = <T extends z.ZodRawShape>(shape: T = {} as T, options: ListQueryOptions = {}) => {
  const maxLimit = options.maxLimit ?? 100;
  const defaultLimit = options.defaultLimit ?? 50;
  if (!Number.isInteger(maxLimit) || maxLimit < 0) throw new RangeError('maxLimit must be a nonnegative integer.');
  if (!Number.isInteger(defaultLimit) || defaultLimit < 0 || defaultLimit > maxLimit)
    throw new RangeError('defaultLimit must be a nonnegative integer no greater than maxLimit.');

  return z.strictObject({
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(0).max(maxLimit).default(defaultLimit),
    ...shape,
  });
};
