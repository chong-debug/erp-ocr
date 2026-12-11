import { ContractualLocation } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { SimpleResult } from './common';
import { CoreApiError } from './errors';

export const ContractualLocationQuery = z.object({ contract: objectId() });
export type ContractualLocationQuery = z.infer<typeof ContractualLocationQuery>;

export const ConfirmContractualLocationsData = z.object({ contract: objectId() });
export type ConfirmContractualLocationsData = z.infer<typeof ConfirmContractualLocationsData>;

/** Adopted contract locations; follows saferp `contractualLocationContract`. */
export const contractualLocationContract = buildContract((c) =>
  c
    .prefix('/contractual-locations')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError),
    )
    .endpoints({
      getContractualLocations: (e) =>
        e
          .method('GET')
          .summary("List a contract's locations")
          .prepare((p) => p.query(ContractualLocationQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(ContractualLocation))),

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
