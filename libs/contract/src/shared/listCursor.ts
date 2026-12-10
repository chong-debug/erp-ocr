import { z } from 'zod';

export const ListCursorRes = <TItem extends z.ZodType, TCursor extends z.ZodType>(item: TItem, cursor: TCursor) =>
  z.object({
    items: z.array(item),
    nextCursor: cursor.nullable(),
  });
