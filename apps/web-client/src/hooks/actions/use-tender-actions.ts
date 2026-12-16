import type { TenderAiModelsBody, TenderRerunBody, TenderSubmitAction } from '@erp-ocr/contract/core';
import type { DraftContractualLocation } from '@erp-ocr/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { contractualLocationKeys } from '../fetch/use-contractual-locations';
import { locationKeys } from '../fetch/use-locations';
import { serviceContractKeys } from '../fetch/use-service-contracts';
import { tenderJobKeys } from '../fetch/use-tender-jobs';

/** Tender job commands, named after the dashboard's `useTenderActions`; each refreshes the affected lists. */
export function useTenderActions() {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all(
      [tenderJobKeys.all, contractualLocationKeys.all, locationKeys.all, serviceContractKeys.all].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  const submit = useMutation({
    mutationFn: ({
      contractId,
      files,
      action,
      autoExtract,
    }: {
      contractId: string;
      files: File[];
      action: TenderSubmitAction;
      autoExtract: boolean;
    }) =>
      unwrap(
        coreServerClient.tender.actions.submitJob(
          { contractId: new ObjectId(contractId), action, autoExtract: autoExtract ? 'true' : 'false' },
          { file: files },
        ),
      ),
    onSettled,
  });
  const rerun = useMutation({
    mutationFn: ({ jobId, body }: { jobId: string; body: TenderRerunBody }) =>
      unwrap(coreServerClient.tender.actions.rerunJob(jobId, body)),
    onSettled,
  });
  const models = useMutation({
    mutationFn: (body: TenderAiModelsBody) => unwrap(coreServerClient.tender.actions.setAiModels(body)),
    onSuccess: (settings) => queryClient.setQueryData(tenderJobKeys.ai(), settings),
  });
  const resume = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.tender.actions.resumeJob(jobId)),
    onSettled,
  });
  const fallback = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.tender.actions.approveModelFallback(jobId)),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.tender.actions.deleteJobProgress(jobId)),
    onSettled,
  });
  const adopt = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.tender.actions.adoptJobDraftLocations(jobId)),
    onSettled,
  });
  const patch = useMutation({
    mutationFn: ({ jobId, locations }: { jobId: string; locations: DraftContractualLocation[] }) =>
      unwrap(coreServerClient.tender.actions.patchJobDraftLocations(jobId, { locations })),
    onSuccess: (_, { jobId }) => queryClient.invalidateQueries({ queryKey: tenderJobKeys.draftLocations(jobId) }),
  });
  const mutations = [submit, rerun, resume, fallback, remove, adopt, patch];

  return {
    /** `autoExtract` (paid) lets a `parse` upload learn tables no template fits without asking. */
    submitJob: (contractId: string, files: File[], action: TenderSubmitAction = 'parse', autoExtract = false) =>
      submit.mutateAsync({ contractId, files, action, autoExtract }),
    /**
     * Queues a re-run of a finished job as a new job; the earlier job and its drafts are kept. `parse` is free;
     * `pages` chooses the pages to read.
     */
    rerunJob: (jobId: string, body: TenderRerunBody) => rerun.mutateAsync({ jobId, body }),
    resumeJob: resume.mutateAsync,
    /** Runs a failed job again with its discovery model in place of an extraction model that gave no answer. */
    approveModelFallback: fallback.mutateAsync,
    deleteJobProgress: remove.mutateAsync,
    adoptJobDraftLocations: adopt.mutateAsync,
    patchJobDraftLocations: (jobId: string, locations: DraftContractualLocation[]) =>
      patch.mutateAsync({ jobId, locations }),
    /** The job a re-run, resume, delete or adopt is running for. */
    pendingJobId: rerun.isPending
      ? rerun.variables.jobId
      : [resume, fallback, remove, adopt].find((m) => m.isPending)?.variables,
    /** Shared settings: changing a model applies to everyone's later paid jobs. */
    setAiModels: models.mutateAsync,
    isSettingModels: models.isPending,
    modelsError: models.error,
    isSubmitting: submit.isPending,
    isAdopting: adopt.isPending,
    isPatching: patch.isPending,
    isLoading: mutations.some((m) => m.isPending),
    error: mutations.find((m) => m.error)?.error ?? null,
    resetActionState: () => mutations.forEach((m) => m.reset()),
  };
}
