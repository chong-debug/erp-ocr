import { User as UserSchema } from '@erp-ocr/schema';
import { buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

export const MeRes = UserSchema.omit({ authAccountId: true, authTokensValidAfter: true });
export type MeRes = z.infer<typeof MeRes>;

export const meContr = buildContract((c) =>
  c.prefix('auth').endpoints({
    me: (e) =>
      e
        .method('GET')
        .path('/me')
        .parse((p) => p.success.object(200, MeRes)),
  }),
);
