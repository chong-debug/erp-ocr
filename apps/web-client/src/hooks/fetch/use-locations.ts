import type { LocationListQuery } from '@erp-ocr/contract/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const locationKeys = {
  all: ['locations'] as const,
  list: (contractId: string, query: object) => [...locationKeys.all, contractId, 'list', query] as const,
  count: (contractId: string, filter: object) => [...locationKeys.all, contractId, 'count', filter] as const,
};

export type LocationsQuery = Omit<LocationListQuery, 'contract'>;

/** One page of a contract's sites and the number matching the same filter, like the dashboard's `useLocations`. */
export function useLocations(contractId: string, { skip, limit, sort, ...filter }: LocationsQuery) {
  const contract = new ObjectId(contractId);
  const list = useQuery({
    queryKey: locationKeys.list(contractId, { skip, limit, sort, ...filter }),
    queryFn: () => unwrap(coreServerClient.location.actions.getLocations({ ...filter, contract, skip, limit, sort })),
    placeholderData: keepPreviousData,
  });
  const count = useQuery({
    queryKey: locationKeys.count(contractId, filter),
    queryFn: () => unwrap(coreServerClient.location.actions.countLocations({ ...filter, contract })),
    placeholderData: keepPreviousData,
  });
  return {
    locations: list.data,
    totalItems: count.data ?? 0,
    loading: list.isFetching || count.isFetching,
    error: list.error ?? count.error,
    refetch: () => Promise.all([list.refetch(), count.refetch()]),
  };
}
