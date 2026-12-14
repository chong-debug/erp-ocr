import type { ContractualLocationInit, ContractualLocationPatch } from '@erp-ocr/contract/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ObjectId } from 'bson';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { contractualLocationKeys } from '../fetch/use-contractual-locations';
import { fs251Keys } from '../fetch/use-fs251';
import { serviceContractKeys } from '../fetch/use-service-contracts';

/** Contractual location commands; each refreshes the location lists and the contract's confirmation. */
export function useContractualLocationActions() {
  const queryClient = useQueryClient();
  const onSettled = () =>
    Promise.all(
      // Updating or confirming locations matches the contract's FS251 records again.
      [serviceContractKeys.all, contractualLocationKeys.all, fs251Keys.all].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  const confirm = useMutation({
    mutationFn: (contractId: string) =>
      unwrap(
        coreServerClient.contractualLocation.actions.confirmContractualLocations({
          contract: new ObjectId(contractId),
        }),
      ),
    onSettled,
  });
  const create = useMutation({
    mutationFn: (init: ContractualLocationInit) =>
      unwrap(coreServerClient.contractualLocation.actions.createContractualLocation(init)),
    onSettled,
  });
  // Like the dashboard's bulk fill, each location is patched on its own; failures are counted, not thrown.
  const bulkUpdate = useMutation({
    mutationFn: async ({ ids, patch }: { ids: readonly ObjectId[]; patch: ContractualLocationPatch }) => {
      const results = await Promise.allSettled(
        ids.map((id) => unwrap(coreServerClient.contractualLocation.actions.updateContractualLocation(id, patch))),
      );
      return {
        updated: results.filter((r) => r.status === 'fulfilled').length,
        failed: results.filter((r) => r.status === 'rejected').length,
      };
    },
    onSettled,
  });
  const mutations = [confirm, create, bulkUpdate];
  return {
    confirmContractualLocations: confirm.mutateAsync,
    createContractualLocation: create.mutateAsync,
    bulkUpdateContractualLocations: bulkUpdate.mutateAsync,
    isLoading: mutations.some((m) => m.isPending),
    error: mutations.find((m) => m.error)?.error ?? null,
    createError: create.error,
    resetCreate: create.reset,
  };
}
