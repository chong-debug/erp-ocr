import { authContract, type TokenResponse } from '@erp-ocr/contract/auth';
import { buildTRestClients, type Interceptor } from '@jig-software/trest-client';
import { atom } from 'jotai';

import { BASE } from '../../api/base';
import { store } from '../../stores/store';

/** auth-server routes; Vite and the production site send `/api/v1/auth` to the auth server. */
export const authClient = buildTRestClients({ auth: authContract }, (c) => c.baseUrl(BASE));

export interface AccessToken {
  accessToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

/**
 * The signed-in user's access token, as the dashboard's `tokenAtom`. It is kept in memory only: a page load renews it
 * from the HttpOnly refresh cookie, so no token is stored where page scripts could read it later.
 */
export const tokenAtom = atom<AccessToken | undefined>(undefined);

/** Renew this long before expiry so a request never leaves with a token about to lapse. */
const EXPIRY_MARGIN_MS = 30_000;

const toAccessToken = (res: TokenResponse): AccessToken => ({
  accessToken: res.accessToken,
  expiresAt: Date.now() + res.expiresIn * 1000,
});

let refreshing: Promise<AccessToken | undefined> | undefined;
/** After a failed renewal, wait for a login instead of asking the auth server again on every request. */
let signedOut = false;

/** Keep the token from a login or refresh response. */
export function setSession(res: TokenResponse) {
  signedOut = false;
  store.set(tokenAtom, toAccessToken(res));
}

export function clearSession() {
  signedOut = true;
  store.set(tokenAtom, undefined);
}

/** A current access token, renewed from the refresh cookie when needed; refreshes are serialized as auth requires. */
export function ensureAccessToken(): Promise<AccessToken | undefined> {
  const token = store.get(tokenAtom);
  if (token && token.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return Promise.resolve(token);
  if (!token && signedOut) return Promise.resolve(undefined);
  refreshing ??= authClient.auth.actions
    .refresh()
    .then(([error, res]) => {
      if (error) {
        clearSession();
        return undefined;
      }
      setSession(res);
      return store.get(tokenAtom);
    })
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

/** Sends `Authorization: Bearer`, which core-server requires for writes; a 401 ends the session. */
export const authInterceptor: Interceptor = async (ctx, next) => {
  const token = await ensureAccessToken();
  if (token) (ctx.request.headers ??= {})['authorization'] = `Bearer ${token.accessToken}`;
  await next();
  if (token && ctx.response?.status === 401) clearSession();
};

export async function logout() {
  await authClient.auth.actions.logout();
  clearSession();
}
