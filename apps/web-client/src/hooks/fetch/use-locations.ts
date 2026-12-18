import type { LocationQuery } from '@erp-ocr/contract/core';
import type { Location } from '@erp-ocr/schema';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { retryUnlessNotFound } from '../../api/errors';
import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const locationKeys = {
  all: ['locations'] as const,
  list: (contractId: string, query: object) => [...locationKeys.all, contractId, 'list', query] as const,
  everything: (contractId: string) => [...locationKeys.all, contractId, 'everything'] as const,
  count: (contractId: string, filter: object) => [...locationKeys.all, contractId, 'count', filter] as const,
  one: (id: string) => [...locationKeys.all, 'one', id] as const,
  certificates: (id: string) => [...locationKeys.all, 'one', id, 'certificates'] as const,
};

export type LocationsQuery = Omit<LocationQuery, 'contract'>;

/** The API's largest page of sites. */
const SITE_PAGE = 100;

/** Every site of a contract, read a page at a time, for filing them under their contractual locations. */
export function useAllLocations(contractId: string) {
  const result = useQuery({
    queryKey: locationKeys.everything(contractId),
    queryFn: async () => {
      const contract = new ObjectId(contractId);
      const sites: Location[] = [];
      for (;;) {
        const page = await unwrap(
          coreServerClient.location.actions.getLocations({
            contract,
            skip: sites.length,
            limit: SITE_PAGE,
            sort: [['name', 1]],
          }),
        );
        sites.push(...page);
        if (page.length < SITE_PAGE) return sites;
      }
    },
  });
  return { locations: result.data, loading: result.isPending, error: result.error, refetch: result.refetch };
}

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

/** One site, for its detail page; saferp `useLocation`. */
export function useLocation(id: string) {
  const result = useQuery({
    queryKey: locationKeys.one(id),
    queryFn: () => unwrap(coreServerClient.location.actions.getLocation(new ObjectId(id))),
    enabled: ObjectId.isValid(id),
    retry: retryUnlessNotFound,
  });
  return { location: result.data, loading: result.isPending, error: result.error, refetch: result.refetch };
}

/** The FS251 certificates filed under a site, as read from their scans, for its FS251 tab. */
export function useLocationCertificates(id: string) {
  const result = useQuery({
    queryKey: locationKeys.certificates(id),
    queryFn: () => unwrap(coreServerClient.location.actions.getLocationCertificates(new ObjectId(id))),
    enabled: ObjectId.isValid(id),
    retry: retryUnlessNotFound,
  });
  return { certificates: result.data, loading: result.isPending, error: result.error, refetch: result.refetch };
}
