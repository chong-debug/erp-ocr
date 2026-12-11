import type { ServiceContractInit } from '@erp-ocr/contract/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { serviceContractKeys } from '../fetch/use-service-contracts';

export function useServiceContractActions() {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (init: ServiceContractInit) =>
      unwrap(coreServerClient.serviceContracts.actions.createServiceContract(init)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: serviceContractKeys.all }),
  });
  return {
    createServiceContract: create.mutateAsync,
    isLoading: create.isPending,
    error: create.error,
    resetActionState: create.reset,
  };
}
