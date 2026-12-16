import type { TenderKeywordBody } from '@erp-ocr/contract/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { tenderKeywordKeys } from '../fetch/use-tender-keywords';

/** Adding and removing tender keywords; each answer is the new list, and page discovery is read again. */
export function useTenderKeywordActions() {
  const queryClient = useQueryClient();
  const onSuccess = (keywords: Awaited<ReturnType<typeof listCall>>) => {
    queryClient.setQueryData(tenderKeywordKeys.list(), keywords);
    return queryClient.invalidateQueries({ queryKey: [...tenderKeywordKeys.all, 'pages'] });
  };
  const add = useMutation({
    mutationFn: (body: TenderKeywordBody) => unwrap(coreServerClient.tender.actions.addKeyword(body)),
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: (body: TenderKeywordBody) => unwrap(coreServerClient.tender.actions.removeKeyword(body)),
    onSuccess,
  });
  return {
    addKeyword: add.mutateAsync,
    removeKeyword: remove.mutateAsync,
    busy: add.isPending || remove.isPending,
    error: add.error ?? remove.error ?? null,
  };
}

const listCall = () => unwrap(coreServerClient.tender.actions.listKeywords());
