import { useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const contractualLocationKeys = {
  all: ['contractualLocations'] as const,
  contract: (contractId: string) => [...contractualLocationKeys.all, contractId] as const,
};

export function useContractualLocations(contractId: string) {
  const query = useQuery({
    queryKey: contractualLocationKeys.contract(contractId),
    queryFn: () =>
      unwrap(
        coreServerClient.contractualLocation.actions.getContractualLocations({ contract: new ObjectId(contractId) }),
      ),
  });
  return { locations: query.data, loading: query.isPending, error: query.error, refetch: query.refetch };
}
