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
    mutationFn: ({ contractId, files }: { contractId: string; files: File[] }) =>
      unwrap(coreServerClient.tender.actions.submitJob({ contractId: new ObjectId(contractId) }, { file: files })),
    onSettled,
  });
  const resume = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.tender.actions.resumeJob(jobId)),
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
  const mutations = [submit, resume, remove, adopt, patch];

  return {
    submitJob: (contractId: string, files: File[]) => submit.mutateAsync({ contractId, files }),
    resumeJob: resume.mutateAsync,
    deleteJobProgress: remove.mutateAsync,
    adoptJobDraftLocations: adopt.mutateAsync,
    patchJobDraftLocations: (jobId: string, locations: DraftContractualLocation[]) =>
      patch.mutateAsync({ jobId, locations }),
    /** The job a resume, delete or adopt is running for. */
    pendingJobId: [resume, remove, adopt].find((m) => m.isPending)?.variables,
    isSubmitting: submit.isPending,
    isAdopting: adopt.isPending,
    isPatching: patch.isPending,
    isLoading: mutations.some((m) => m.isPending),
    error: mutations.find((m) => m.error)?.error ?? null,
    resetActionState: () => mutations.forEach((m) => m.reset()),
  };
}
