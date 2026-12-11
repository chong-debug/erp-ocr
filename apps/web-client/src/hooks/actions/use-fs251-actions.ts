import { useMutation, useQueryClient } from '@tanstack/react-query';

import { OcrUploadResult } from '../../lib/ocr-poc/api';
import { ocrPocClient, OcrPocError, toOcrPocError, unwrap } from '../../lib/ocr-poc/client';
import { ocrPocKeys } from '../fetch/use-ocr-poc-state';

/** The PoC reads at most this many files per job, and this many pages per file. */
export const FS251_MAX_FILES = 100;
export const FS251_MAX_FILE_PAGES = 80;

/** One uploaded file's outcome; a failed file does not stop the others. */
export interface Fs251Receipt {
  name: string;
  result?: OcrUploadResult;
  error?: string;
}

/** The files' receipts, and why their OCR job could not be queued, if it could not. */
export interface Fs251Submission {
  receipts: Fs251Receipt[];
  queueError?: OcrPocError;
}

async function uploadCertificate(pocContractId: string, file: File): Promise<OcrUploadResult> {
  const [error, result] = await ocrPocClient.actions.uploadDocument(
    { contractId: pocContractId, kind: 'certificates', filename: file.name },
    file,
  );
  if (result !== null) return result;
  // An unchanged file is not a failure: the contract declares that 200 answer as an error status.
  if (error.kind === 'response' && error.status === 200) return OcrUploadResult.parse(error.error);
  throw toOcrPocError(error);
}

const failureMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * FS251 commands against the OCR PoC, after the dashboard's FS251 page. Each refreshes the contract's PoC state.
 * With a `visionModel` the PoC runs paid vision OCR; without one, free local reference OCR.
 */
export function useFs251Actions(pocContractId: string) {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: ocrPocKeys.state(pocContractId) });

  const register = useMutation({
    mutationFn: (title: string) => unwrap(ocrPocClient.actions.createContract({ id: pocContractId, title })),
    onSettled,
  });
  const submit = useMutation({
    mutationFn: async ({ files, visionModel }: { files: File[]; visionModel?: string }): Promise<Fs251Submission> => {
      const receipts: Fs251Receipt[] = [];
      // The PoC stores one file per request; upload in order so receipts keep the chosen order.
      for (const file of files.slice(0, FS251_MAX_FILES)) {
        try {
          receipts.push({ name: file.name, result: await uploadCertificate(pocContractId, file) });
        } catch (error) {
          receipts.push({ name: file.name, error: failureMessage(error) });
        }
      }
      // Only new or changed files are active; an unchanged file was read before.
      const sources = receipts.flatMap((receipt) =>
        receipt.result?.document.active ? [receipt.result.document.source] : [],
      );
      if (!sources.length) return { receipts };
      const [error, queued] = await ocrPocClient.actions.queueJob({
        kind: 'certificates',
        contractId: pocContractId,
        sources,
        limit: FS251_MAX_FILES,
        pageLimit: FS251_MAX_FILE_PAGES,
        referenceOnly: !visionModel,
        ...(visionModel && { models: { fs251Vision: visionModel } }),
      });
      return queued === null ? { receipts, queueError: toOcrPocError(error) } : { receipts };
    },
    onSettled,
  });
  const resume = useMutation({
    mutationFn: (jobId: string) => unwrap(ocrPocClient.actions.resumeJob(jobId)),
    onSettled,
  });

  return {
    registerContract: register.mutateAsync,
    isRegistering: register.isPending,
    registerError: register.error,
    submitCertificates: (files: File[], visionModel?: string) => submit.mutateAsync({ files, visionModel }),
    submission: submit.data,
    isSubmitting: submit.isPending,
    resumeJob: resume.mutateAsync,
    resumingJobId: resume.isPending ? resume.variables : undefined,
    resumeError: resume.error,
  };
}
