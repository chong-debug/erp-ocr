import type { LocationInit } from '@erp-ocr/contract/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { contractualLocationKeys } from '../fetch/use-contractual-locations';
import { locationKeys } from '../fetch/use-locations';

/** Site commands; adding a site refreshes both the overview and the contractual location groups. */
export function useLocationActions() {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (init: LocationInit) => unwrap(coreServerClient.location.actions.createLocation(init)),
    onSettled: () =>
      Promise.all(
        [locationKeys.all, contractualLocationKeys.all].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
  return { createLocation: create.mutateAsync, isLoading: create.isPending, error: create.error, reset: create.reset };
}
