import { useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const serviceContractKeys = {
  all: ['serviceContracts'] as const,
  one: (contractId: string) => [...serviceContractKeys.all, contractId] as const,
};

export function useServiceContracts() {
  const query = useQuery({
    queryKey: serviceContractKeys.all,
    queryFn: () => unwrap(coreServerClient.serviceContracts.actions.getServiceContracts()),
  });
  return { serviceContracts: query.data, loading: query.isPending, error: query.error, refetch: query.refetch };
}

/** The contract a contract page belongs to; like the dashboard's contract loader data. */
export function useServiceContract(contractId: string) {
  const query = useQuery({
    queryKey: serviceContractKeys.one(contractId),
    queryFn: () => unwrap(coreServerClient.serviceContracts.actions.getServiceContract(new ObjectId(contractId))),
    enabled: ObjectId.isValid(contractId),
  });
  return { serviceContract: query.data, loading: query.isPending, error: query.error, refetch: query.refetch };
}
