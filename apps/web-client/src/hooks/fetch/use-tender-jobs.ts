import type { TenderJobListQuery } from '@erp-ocr/contract/core';
import type { TenderJobProgressResult } from '@erp-ocr/schema';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export type TenderJobListType = TenderJobListQuery['type'];

export const tenderJobKeys = {
  all: ['tenderJobs'] as const,
  list: (type: TenderJobListType, contractId?: string) => [...tenderJobKeys.all, 'list', type, contractId] as const,
  progress: (jobId: string) => [...tenderJobKeys.all, 'progress', jobId] as const,
  draftLocations: (jobId: string) => [...tenderJobKeys.all, 'draftLocations', jobId] as const,
  ai: () => [...tenderJobKeys.all, 'ai'] as const,
};

/** A job is paid when it was given models: every action but `parse`, and `parse` with auto-extract on. */
export const isPaidJob = (job: TenderJobProgressResult) => job.models.extraction !== null;

/** The model fallback a failed job offers, when its extraction model gave no answer and it waits for approval. */
export const pendingFallback = (job: TenderJobProgressResult) =>
  job.status === 'failed' && job.modelFallback && !job.modelFallback.approvedAt ? job.modelFallback : null;

/**
 * Waiting or running jobs. Failed free jobs stay in the in-progress list until they are resumed or deleted; failed
 * paid jobs are listed with the finished ones.
 */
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

/**
 * Whether paid tender steps can run: the OpenRouter key, the chosen models, the models to choose from and the funds.
 * `refreshModels` reads the provider's model list again; `refetch` reads the funds again.
 */
export function useTenderAiSettings() {
  const queryClient = useQueryClient();
  const get = (refresh: boolean) =>
    unwrap(coreServerClient.tender.actions.getAiSettings({ refresh: refresh ? 'true' : undefined }));
  const query = useQuery({ queryKey: tenderJobKeys.ai(), queryFn: () => get(false), staleTime: 60_000 });
  return {
    settings: query.data,
    loading: query.isPending,
    fetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
    refreshModels: () =>
      queryClient.fetchQuery({ queryKey: tenderJobKeys.ai(), queryFn: () => get(true), staleTime: 0 }),
  };
}
