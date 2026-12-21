import { ServiceContract } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { CoreApiError } from './errors';

/**
 * What erp-ocr asks for when creating a contract: the job number and name of saferp's `ServiceContractInit`, both
 * required. saferp's other fields are unused here and stay unset.
 */
export const ServiceContractInit = z
  .object({
    jobNumber: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(200).describe('Contract name'),
  })
  .strict();
export type ServiceContractInit = z.infer<typeof ServiceContractInit>;

/** The service contracts that tender and FS251 documents are extracted for; follows saferp `serviceContractContract`. */
export const serviceContractContract = buildContract((c) =>
  c
    .prefix('/service-contracts')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError)
        .error.object(409, CoreApiError),
    )
    .endpoints({
      createServiceContract: (e) =>
        e
          .method('POST')
          .summary('Create a service contract')
          .prepare((p) => p.body.json(ServiceContractInit).annotate<[serviceContractInit: A]>())
          .parse((p) => p.success.object(201, ServiceContract)),

      getServiceContracts: (e) =>
        e
          .method('GET')
          .summary('List service contracts')
          .parse((p) => p.success.object(200, z.array(ServiceContract))),

      getServiceContract: (e) =>
        e
          .method('GET')
          .summary('Get a service contract')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[id: A]>())
          .parse((p) => p.success.object(200, ServiceContract)),
    }),
);
