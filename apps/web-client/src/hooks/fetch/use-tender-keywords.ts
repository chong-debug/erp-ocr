import { useQuery } from '@tanstack/react-query';

import { coreServerClient, unwrap } from '../../lib/core-server/client';

export const tenderKeywordKeys = {
  all: ['tenderKeywords'] as const,
  list: () => [...tenderKeywordKeys.all, 'list'] as const,
  pages: (jobId: string) => [...tenderKeywordKeys.all, 'pages', jobId] as const,
};

/** The tender keyword list: printed column headers and the location columns they point to. */
export function useTenderKeywords() {
  const query = useQuery({
    queryKey: tenderKeywordKeys.list(),
    queryFn: () => unwrap(coreServerClient.tender.actions.listKeywords()),
  });
  return { keywords: query.data, loading: query.isPending, error: query.error };
}

/** Keyword discovery over a job's files with the current keywords, read only when asked for. */
export function useTenderJobPages(jobId: string, enabled: boolean) {
  const query = useQuery({
    queryKey: tenderKeywordKeys.pages(jobId),
    queryFn: () => unwrap(coreServerClient.tender.actions.getJobPages(jobId)),
    enabled,
  });
  return { pages: query.data, loading: query.isPending && enabled, error: query.error };
}
