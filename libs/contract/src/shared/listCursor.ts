import { z } from 'zod';

export const ListCursorResponse = <TItem extends z.ZodType, TCursor extends z.ZodType>(item: TItem, cursor: TCursor) =>
  z.object({
    items: z.array(item),
    nextCursor: cursor.nullable(),
  });
