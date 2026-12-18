import type { ContractualLocationWithLocationsQuery } from '@erp-ocr/contract/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { retryUnlessNotFound } from '../../api/errors';
import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const contractualLocationKeys = {
  all: ['contractualLocations'] as const,
  contract: (contractId: string) => [...contractualLocationKeys.all, contractId] as const,
  groups: (contractId: string, query: object) =>
    [...contractualLocationKeys.contract(contractId), 'groups', query] as const,
  one: (id: string) => [...contractualLocationKeys.all, 'one', id] as const,
};

export type LocationGroupsQuery = Omit<ContractualLocationWithLocationsQuery, 'contract'>;

/** One page of contractual locations with their sites; the previous page stays shown while the next loads. */
export function useLocationGroups(contractId: string, query: LocationGroupsQuery) {
  const result = useQuery({
    queryKey: contractualLocationKeys.groups(contractId, query),
    queryFn: () =>
      unwrap(
        coreServerClient.contractualLocation.actions.getLocationGroups({
          ...query,
          contract: new ObjectId(contractId),
        }),
      ),
    placeholderData: keepPreviousData,
  });
  return {
    groups: result.data?.groups,
    totalGroups: result.data?.totalGroups ?? 0,
    loading: result.isFetching,
    error: result.error,
    refetch: result.refetch,
  };
}

/** Every contractual location of a contract, for looking locations up by ID. */
export function useContractualLocations(contractId: string) {
  const result = useQuery({
    queryKey: [...contractualLocationKeys.contract(contractId), 'all'] as const,
    queryFn: () =>
      unwrap(
        coreServerClient.contractualLocation.actions.getContractualLocations({ contract: new ObjectId(contractId) }),
      ),
  });
  return { locations: result.data, loading: result.isPending, error: result.error, refetch: result.refetch };
}

/** One contractual location, for its detail page; saferp `useContractualLocationActions().fetchContractualLocation`. */
export function useContractualLocation(id: string) {
  const result = useQuery({
    queryKey: contractualLocationKeys.one(id),
    queryFn: () => unwrap(coreServerClient.contractualLocation.actions.getContractualLocation(new ObjectId(id))),
    enabled: ObjectId.isValid(id),
    retry: retryUnlessNotFound,
  });
  return { location: result.data, loading: result.isPending, error: result.error, refetch: result.refetch };
}
