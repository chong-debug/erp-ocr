import { serializable } from '@jig-software/trest-core';
import { EJSON } from 'bson';
import { z } from 'zod';

/** Typed cursor values in application code, serialized into one query parameter. */
export const CursorSpec = <T extends z.ZodRawShape>(shape: T) => {
  const cursor = z.strictObject(shape);
  return serializable(cursor, {
    forward: (value) => EJSON.stringify(value, { relaxed: false }),
    backward: (value) => cursor.parse(EJSON.parse(value, { relaxed: true })),
  });
};
