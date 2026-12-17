import type { Fs251JobQuery } from '@erp-ocr/contract/core';
import type { Fs251JobProgressResult } from '@erp-ocr/schema';
import { useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export type Fs251JobListType = Fs251JobQuery['type'];

export const fs251Keys = {
  all: ['fs251'] as const,
  jobs: (type: Fs251JobListType, contractId: string) => [...fs251Keys.all, 'jobs', type, contractId] as const,
  records: (contractId: string) => [...fs251Keys.all, 'records', contractId] as const,
  vision: () => [...fs251Keys.all, 'vision'] as const,
};

export const isActiveFs251Job = (job: Fs251JobProgressResult) => job.status === 'queued' || job.status === 'processing';

/** A contract's FS251 jobs, like `useTenderJobs`; polls quickly while a job is queued or processing. */
export function useFs251Jobs(type: Fs251JobListType, contractId: string) {
  const query = useQuery({
    queryKey: fs251Keys.jobs(type, contractId),
    queryFn: () => unwrap(coreServerClient.fs251.actions.listJobs({ type, contractId: new ObjectId(contractId) })),
    refetchInterval: (q) => (q.state.data?.some(isActiveFs251Job) ? 3_000 : 60_000),
  });
  return {
    jobs: query.data,
    loading: query.isPending,
    fetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * A contract's FS251 records, ordered by file name and page. Pass `polling` while a job runs, so records appear as
 * pages are read.
 */
export function useFs251Records(contractId: string, polling = false) {
  const query = useQuery({
    queryKey: fs251Keys.records(contractId),
    queryFn: () => unwrap(coreServerClient.fs251.actions.listRecords({ contractId: new ObjectId(contractId) })),
    refetchInterval: polling ? 5_000 : false,
  });
  return { records: query.data, loading: query.isPending, error: query.error };
}

/** Whether vision extraction can run: the OpenRouter key, the chosen model, the models and the funds. */
export function useFs251VisionSettings() {
  const query = useQuery({
    queryKey: fs251Keys.vision(),
    queryFn: () => unwrap(coreServerClient.fs251.actions.getVisionSettings()),
    staleTime: 60_000,
  });
  return {
    settings: query.data,
    loading: query.isPending,
    fetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
