import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { contractualLocationKeys } from '../fetch/use-contractual-locations';
import { serviceContractKeys } from '../fetch/use-service-contracts';

export function useContractualLocationActions() {
  const queryClient = useQueryClient();
  const confirm = useMutation({
    mutationFn: (contractId: string) =>
      unwrap(
        coreServerClient.contractualLocation.actions.confirmContractualLocations({
          contract: new ObjectId(contractId),
        }),
      ),
    onSettled: () =>
      Promise.all(
        [serviceContractKeys.all, contractualLocationKeys.all].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
  return {
    confirmContractualLocations: confirm.mutateAsync,
    isLoading: confirm.isPending,
    error: confirm.error,
  };
}
