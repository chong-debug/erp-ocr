import { CursorSpec } from '@erp-ocr/contract/shared';
import { objectId } from '@jig-software/zod-bson';
import { ObjectId } from 'bson';
import { expect, it } from 'vitest';
import { z } from 'zod';

it('round-trips different cursor sort values, including BSON identifiers and dates', () => {
  const cursor = CursorSpec({ name: z.string(), score: z.number(), at: z.date(), _id: objectId() });
  const value = { name: 'A,_日本語', score: 42.5, at: new Date('2026-01-01T00:00:00.000Z'), _id: new ObjectId() };
  const decoded = cursor.backward.parse(cursor.forward.parse(value));
  expect(decoded.name).toBe(value.name);
  expect(decoded.score).toBe(value.score);
  expect(decoded.at).toEqual(value.at);
  expect(decoded._id.toHexString()).toBe(value._id.toHexString());
  expect(cursor.backward.safeParse('{"score":42.5}').success).toBe(false);
  expect(cursor.backward.safeParse('broken').success).toBe(false);
});
