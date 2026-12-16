import { z } from 'zod';

import { CountResponse } from './count';

export const ListPageResponse = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    total: CountResponse,
  });
