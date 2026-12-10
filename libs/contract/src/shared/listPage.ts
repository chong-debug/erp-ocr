import { z } from 'zod';

import { CountRes } from './count';

export const ListPageRes = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    total: CountRes,
  });
