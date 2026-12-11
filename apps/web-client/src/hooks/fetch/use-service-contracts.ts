import { useQuery } from '@tanstack/react-query';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const serviceContractKeys = {
  all: ['serviceContracts'] as const,
};

export function useServiceContracts() {
  const query = useQuery({
    queryKey: serviceContractKeys.all,
    queryFn: () => unwrap(coreServerClient.serviceContracts.actions.getServiceContracts()),
  });
  return { serviceContracts: query.data, loading: query.isPending, error: query.error, refetch: query.refetch };
}
