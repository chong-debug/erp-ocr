import { I18nProvider } from '@lingui/react';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { Provider } from 'jotai';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import 'virtual:uno.css';
import './tokens.css';
import { apiErrorDiagnostics, isNonRetryableClientError } from './api/errors';
import { i18n } from './i18n';
import { notifyMutationError } from './notifications/apiErrors';
import { routeTree } from './routeTree.gen';
import { store } from './stores/store';
import { bindUi } from './stores/ui';

/** Keep client preparation and contract failures out of retry loops and record safe diagnostics. */
function logClientImplementationError(error: unknown) {
  if (isNonRetryableClientError(error)) {
    console.error('The API client could not prepare or understand the request:', apiErrorDiagnostics(error));
  }
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: logClientImplementationError }),
  mutationCache: new MutationCache({
    onError: (error) => {
      logClientImplementationError(error);
      notifyMutationError(error);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // A mismatch with the contract comes back the same every time: retrying only delays the message.
      retry: (failures, error) => !isNonRetryableClientError(error) && failures < 3,
    },
  },
});

const router = createRouter({ routeTree, context: { queryClient } });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

bindUi();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </I18nProvider>
    </Provider>
  </StrictMode>,
);
