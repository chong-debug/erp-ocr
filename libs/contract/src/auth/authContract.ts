import { A, buildContract } from '@jig-software/trest-core';
import { z } from 'zod';

import { AuthApiError } from './errors';

export const LocalCredentials = z.strictObject({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(64),
});
export type LocalCredentials = z.infer<typeof LocalCredentials>;
export const TokenResponse = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
});
export type TokenResponse = z.infer<typeof TokenResponse>;
export const BrokerAuthenticatedResponse = TokenResponse.extend({ kind: z.literal('authenticated') });
export type BrokerAuthenticatedResponse = z.infer<typeof BrokerAuthenticatedResponse>;
/** Browser-facing auth-server routes; application profile lookup belongs to core-server. */
export const authContract = buildContract((c) =>
  c
    .prefix('auth')
    .parse((p) => p.error.object(401, AuthApiError).error.object(403, AuthApiError).error.object(500, AuthApiError))
    .endpoints({
      localLogin: (e) =>
        e
          .method('POST')
          .path('/local/login')
          .prepare((p) => p.body.json(LocalCredentials).annotate<[payload: A]>())
          .parse((p) =>
            p.success
              .object(200, BrokerAuthenticatedResponse)
              .error.object(400, AuthApiError)
              .error.object(429, AuthApiError),
          ),
      refresh: (e) =>
        e
          .method('POST')
          .path('/refresh')
          .parse((p) => p.success.object(200, TokenResponse)),
      logout: (e) =>
        e
          .method('POST')
          .path('/logout')
          .parse((p) => p.success.void(204)),
    }),
);
