import { ContractualLocation, ContractualLocationWithLocations } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { SortSpec } from '../shared/sortSpec';
import { SimpleResult } from './common';
import { CoreApiError } from './errors';

export const ContractualLocationQuery = z.object({ contract: objectId() });
export type ContractualLocationQuery = z.infer<typeof ContractualLocationQuery>;

export const ConfirmContractualLocationsData = z.object({ contract: objectId() });
export type ConfirmContractualLocationsData = z.infer<typeof ConfirmContractualLocationsData>;

/**
 * A contractual location added by hand. Recipients and teams are saferp contact and team IDs, which erp-ocr does not
 * have yet, so a new location has none.
 */
export const ContractualLocationInit = ContractualLocation.pick({
  contract: true,
  contractualCode: true,
  contractualName: true,
  department: true,
  region: true,
  address: true,
}).extend({
  contractualCode: z.string().trim().min(1),
  contractualName: z.string().trim().min(1),
  region: z.string().trim().min(1),
});
export type ContractualLocationInit = z.infer<typeof ContractualLocationInit>;

/** Fields people may correct; code, contract and tender source stay as adopted. */
export const ContractualLocationPatch = ContractualLocation.pick({
  contractualName: true,
  department: true,
  region: true,
  address: true,
  geometry: true,
}).partial();
export type ContractualLocationPatch = z.infer<typeof ContractualLocationPatch>;

export const LOCATION_GROUP_SORT_FIELDS = ['contractualCode', 'contractualName', 'locationCount'] as const;

export const ContractualLocationWithLocationsSortSpec = SortSpec(LOCATION_GROUP_SORT_FIELDS);

/** saferp `ContractualLocationWithLocationsQuery`: one contract's groups, searched, sorted and paged. */
export const ContractualLocationWithLocationsQuery = z.object({
  contract: objectId(),
  quickSearch: z.string().trim().min(1).optional().describe('Matches code, name, department, region or address'),
  contractualName: z.string().trim().min(1).optional(),
  contractualCode: z.string().trim().min(1).optional(),
  skip: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(10),
  sort: ContractualLocationWithLocationsSortSpec.optional(),
});
export type ContractualLocationWithLocationsQuery = z.infer<typeof ContractualLocationWithLocationsQuery>;

export const ContractualLocationGroupsResult = z.object({
  totalGroups: z.number().int(),
  groups: z.array(ContractualLocationWithLocations),
});
export type ContractualLocationGroupsResult = z.infer<typeof ContractualLocationGroupsResult>;

/** Adopted contract locations; follows saferp `contractualLocationContract`. */
export const contractualLocationContract = buildContract((c) =>
  c
    .prefix('/contractual-locations')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError)
        .error.object(409, CoreApiError),
    )
    .endpoints({
      createContractualLocation: (e) =>
        e
          .method('POST')
          .summary('Add a contractual location by hand')
          .description('Clears an earlier confirmation, like adopting a tender list.')
          .prepare((p) => p.body.json(ContractualLocationInit).annotate<[init: A]>())
          .parse((p) => p.success.object(201, ContractualLocation)),

      getContractualLocations: (e) =>
        e
          .method('GET')
          .summary("List a contract's locations")
          .prepare((p) => p.query(ContractualLocationQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(ContractualLocation))),

      getLocationGroups: (e) =>
        e
          .method('GET')
          .summary("List a contract's locations with the sites filed under each")
          .path('/-/groups')
          .prepare((p) => p.query(ContractualLocationWithLocationsQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, ContractualLocationGroupsResult)),

      getContractualLocation: (e) =>
        e
          .method('GET')
          .summary('Get a contractual location')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[id: A]>())
          .parse((p) => p.success.object(200, ContractualLocation)),

      updateContractualLocation: (e) =>
        e
          .method('PATCH')
          .summary('Correct a contractual location')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).body.json(ContractualLocationPatch).annotate<[id: A, patch: A]>())
          .parse((p) => p.success.object(200, ContractualLocation)),

      confirmContractualLocations: (e) =>
        e
          .method('POST')
          .summary("Confirm a contract's location list")
          .description('Marks the adopted list as final so FS251 matching can start.')
          .path('/-/confirm')
          .prepare((p) => p.body.json(ConfirmContractualLocationsData).annotate<[data: A]>())
          .parse((p) => p.success.object(200, SimpleResult)),
    }),
);
