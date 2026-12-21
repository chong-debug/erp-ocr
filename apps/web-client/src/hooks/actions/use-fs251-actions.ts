import type {
  DefectItem,
  Fs251DecisionAction,
  Fs251ExtractionMode,
  InspectionItem,
  InstallationWorkItem,
  LocationType,
} from '@erp-ocr/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { contractualLocationKeys } from '../fetch/use-contractual-locations';
import { fs251Keys } from '../fetch/use-fs251';
import { locationKeys } from '../fetch/use-locations';

/** core-server reads at most this many files per job, and this many pages per file. */
export const FS251_MAX_FILES = 100;
export const FS251_MAX_FILE_PAGES = 80;

/** Corrected scanned fields of one record; a field left out keeps its value. */
export interface Fs251Correction {
  recordId: string;
  serial?: string | null;
  client?: string;
  premises?: string;
  companyName?: string | null;
  /** Part 1–3 rows; each array given replaces the record's. */
  inspectionItems?: InspectionItem[];
  installationWorks?: InstallationWorkItem[];
  defects?: DefectItem[];
}

export interface Fs251Decision {
  recordId: string;
  action: Fs251DecisionAction;
  contractualLocation?: string;
  /** 類別 of the sublocation an approval files. */
  type?: LocationType;
  note?: string;
}

/**
 * FS251 commands, like `useTenderActions`. Each refreshes the FS251 jobs, records and vision settings, and the sites,
 * since an accepted record files its sublocation under its contractual location.
 */
export function useFs251Actions() {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all(
      [fs251Keys.all, locationKeys.all, contractualLocationKeys.all].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );

  const submit = useMutation({
    mutationFn: ({ contractId, files, mode }: { contractId: string; files: File[]; mode: Fs251ExtractionMode }) =>
      unwrap(
        coreServerClient.fs251.actions.submitJob(
          { contractId: new ObjectId(contractId), mode },
          { file: files.slice(0, FS251_MAX_FILES) },
        ),
      ),
    onSettled,
  });
  const resume = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.fs251.actions.resumeJob(jobId)),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (jobId: string) => unwrap(coreServerClient.fs251.actions.deleteJobProgress(jobId)),
    onSettled,
  });
  const decide = useMutation({
    mutationFn: ({ recordId, action, contractualLocation, type, note }: Fs251Decision) =>
      unwrap(
        coreServerClient.fs251.actions.decideRecord(new ObjectId(recordId), {
          action,
          contractualLocation: contractualLocation ? new ObjectId(contractualLocation) : null,
          ...(type && { type }),
          note: note ?? '',
        }),
      ),
    onSettled,
  });
  const correct = useMutation({
    mutationFn: ({ recordId, ...fields }: Fs251Correction) =>
      unwrap(coreServerClient.fs251.actions.correctRecord(new ObjectId(recordId), fields)),
    onSettled,
  });
  const geography = useMutation({
    mutationFn: ({
      recordId,
      evidenceId,
      candidateId,
    }: {
      recordId: string;
      evidenceId: string;
      candidateId: string;
    }) =>
      unwrap(coreServerClient.fs251.actions.selectRecordGeography(new ObjectId(recordId), { evidenceId, candidateId })),
    onSettled,
  });
  const visionModel = useMutation({
    mutationFn: (model: string | null) => unwrap(coreServerClient.fs251.actions.setVisionModel({ model })),
    onSettled,
  });

  return {
    submitJob: (contractId: string, files: File[], mode: Fs251ExtractionMode) =>
      submit.mutateAsync({ contractId, files, mode }),
    submission: submit.data,
    isSubmitting: submit.isPending,
    submitError: submit.error,
    resetSubmission: submit.reset,
    resumeJob: resume.mutateAsync,
    resumingJobId: resume.isPending ? resume.variables : undefined,
    resumeError: resume.error,
    deleteJob: remove.mutateAsync,
    deletingJobId: remove.isPending ? remove.variables : undefined,
    deleteError: remove.error,
    decideRecord: decide.mutateAsync,
    selectGeography: geography.mutateAsync,
    correctRecord: correct.mutateAsync,
    isReviewing: decide.isPending || geography.isPending || correct.isPending,
    reviewError: decide.error ?? geography.error ?? correct.error,
    resetReview: () => {
      decide.reset();
      geography.reset();
      correct.reset();
    },
    setVisionModel: visionModel.mutateAsync,
    isSettingModel: visionModel.isPending,
    visionModelError: visionModel.error,
  };
}
