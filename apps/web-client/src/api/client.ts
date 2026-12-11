import { TRestClient } from '@jig-software/trest-client';
import type { Contract } from '@jig-software/trest-core';

import { authInterceptor } from '../lib/auth/client';
import { BASE } from './base';

export { BASE };

/** A core-server client that sends the signed-in user's access token. */
export function apiClient<TContract extends Contract>(contract: TContract) {
  return new TRestClient(contract, BASE).use(authInterceptor);
}
