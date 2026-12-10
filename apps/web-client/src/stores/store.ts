import { createStore } from 'jotai';

/**
 * The one jotai store. `main.tsx` passes it to `<Provider>`; code outside React (the API client, the route guards)
 * reads and writes it with `store.get` / `store.set`.
 */
export const store = createStore();
