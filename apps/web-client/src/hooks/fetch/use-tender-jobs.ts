import type { TenderJobListQuery } from '@erp-ocr/contract/core';
import type { TenderJobProgressResult } from '@erp-ocr/schema';
import { useQuery } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export type TenderJobListType = TenderJobListQuery['type'];

export const tenderJobKeys = {
  all: ['tenderJobs'] as const,
  list: (type: TenderJobListType, contractId?: string) => [...tenderJobKeys.all, 'list', type, contractId] as const,
  progress: (jobId: string) => [...tenderJobKeys.all, 'progress', jobId] as const,
  draftLocations: (jobId: string) => [...tenderJobKeys.all, 'draftLocations', jobId] as const,
};

/** Waiting or running jobs; failed jobs stay in the in-progress list until they are resumed or deleted. */
export const isActiveJob = (job: TenderJobProgressResult) => job.status === 'queued' || job.status === 'processing';

/** Lists tender jobs like the dashboard hook; polls quickly while a job is queued or processing. */
export function useTenderJobs(type: TenderJobListType, contractId?: string) {
  const query = useQuery({
    queryKey: tenderJobKeys.list(type, contractId),
    queryFn: () =>
      unwrap(
        coreServerClient.tender.actions.listJobs({
          type,
          contractId: contractId ? new ObjectId(contractId) : undefined,
        }),
      ),
    refetchInterval: (q) => (q.state.data?.some(isActiveJob) ? 3_000 : 60_000),
  });
  return {
    jobs: query.data,
    loading: query.isPending,
    fetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/** Follows one submitted job until it finishes, like the dashboard's `useTenderJob`. */
export function useTenderJob(jobId: string | undefined) {
  const query = useQuery({
    queryKey: tenderJobKeys.progress(jobId ?? ''),
    queryFn: () => unwrap(coreServerClient.tender.actions.getJobProgress(jobId!)),
    enabled: !!jobId,
    refetchInterval: (q) => (q.state.data && !isActiveJob(q.state.data) ? false : 3_000),
  });
  return { job: query.data, error: query.error };
}

export function useTenderJobDraftLocations(jobId: string | undefined) {
  const query = useQuery({
    queryKey: tenderJobKeys.draftLocations(jobId ?? ''),
    queryFn: () => unwrap(coreServerClient.tender.actions.getJobDraftLocations(jobId!)),
    enabled: !!jobId,
  });
  return { locations: query.data?.locations, loading: query.isPending && !!jobId, error: query.error };
}
