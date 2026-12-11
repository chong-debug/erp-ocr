import { useQuery } from '@tanstack/react-query';

import { type OcrState, ocrPocClient, toOcrPocError } from '../../lib/ocr-poc/client';

export const ocrPocKeys = {
  all: ['ocrPoc'] as const,
  state: (pocContractId: string) => [...ocrPocKeys.all, 'state', pocContractId] as const,
};

/**
 * The PoC answers every handled failure with 400 and a message, so an unknown contract is recognized by its message.
 * Its server throws this when `/state` names a contract it has not stored.
 */
const UNKNOWN_CONTRACT = 'Contract not found.';

async function getState(pocContractId: string): Promise<OcrState | null> {
  const [error, state] = await ocrPocClient.actions.getState({ contractId: pocContractId });
  if (state !== null) return state;
  const failure = toOcrPocError(error);
  if (failure.status === 400 && failure.message.startsWith(UNKNOWN_CONTRACT)) return null;
  throw failure;
}

/**
 * The OCR PoC's view of one contract: its FS251 documents, records and jobs, or `null` when the PoC does not know
 * the contract. The PoC keys contracts by job number. Polls quickly while the PoC is processing, slowly otherwise.
 */
export function useOcrPocState(pocContractId: string) {
  const query = useQuery({
    queryKey: ocrPocKeys.state(pocContractId),
    queryFn: () => getState(pocContractId),
    refetchInterval: (q) => (q.state.data?.activeTasks.length ? 3_000 : 30_000),
    retry: false,
  });
  return {
    state: query.data,
    loading: query.isPending,
    fetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
