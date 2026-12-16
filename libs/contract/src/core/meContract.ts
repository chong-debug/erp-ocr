import { User as UserSchema } from '@erp-ocr/schema';
import { buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

export const MeResponse = UserSchema.omit({ authAccountId: true, authTokensValidAfter: true });
export type MeResponse = z.infer<typeof MeResponse>;

export const meContract = buildContract((c) =>
  c.prefix('auth').endpoints({
    me: (e) =>
      e
        .method('GET')
        .path('/me')
        .parse((p) => p.success.object(200, MeResponse)),
  }),
);
