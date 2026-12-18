import { Location, LocationType } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { SortSpec } from '../shared/sortSpec';
import { CoreApiError } from './errors';

export const LOCATION_SORT_FIELDS = [
  'name',
  'type',
  'contractualCode',
  'contractualName',
  'division',
  'region',
  'inspectionFrequency',
  'fs251DeadlineAt',
  'createdAt',
] as const;

export const LocationSortSpec = SortSpec(LOCATION_SORT_FIELDS);

/** saferp `LocationFilter`, limited to the fields erp-ocr stores. Text filters match case-insensitively. */
export const LocationFilter = z.object({
  contract: objectId(),
  quickSearch: z.string().trim().min(1).optional().describe('Matches name, contractual name or code, address, region'),
  type: LocationType.optional(),
  name: z.string().trim().min(1).optional(),
  contractualName: z.string().trim().min(1).optional(),
  contractualCode: z.string().trim().min(1).optional(),
  address: z.string().trim().min(1).optional().describe('Matches English address lines'),
  chiAddress: z.string().trim().min(1).optional().describe('Matches Chinese address lines'),
  fs251DeadlineAtFrom: z.date().optional(),
  fs251DeadlineAtTo: z.date().optional(),
});
export type LocationFilter = z.infer<typeof LocationFilter>;

export const LocationQuery = LocationFilter.extend({
  skip: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(20),
  sort: LocationSortSpec.optional(),
});
export type LocationQuery = z.infer<typeof LocationQuery>;

/**
 * A site filed under an existing contractual location; its contractual name and region come from that location. The
 * organization is a saferp organization record's ID, which erp-ocr does not have, so a new site has none.
 */
export const LocationInit = Location.pick({
  contract: true,
  name: true,
  type: true,
  division: true,
  address: true,
  inspectionFrequency: true,
  normalOpeningPeriods: true,
  remarks: true,
  fs251DeadlineAt: true,
}).extend({
  name: z.string().trim().min(1),
  contractualCode: z.string().trim().min(1),
  remarks: z.string().default(''),
  inspectionFrequency: Location.shape.inspectionFrequency.default('Annually'),
  normalOpeningPeriods: Location.shape.normalOpeningPeriods.default([]),
});
export type LocationInit = z.infer<typeof LocationInit>;

/**
 * saferp `Attachment` of type certificate, as far as erp-ocr has one: an FS251 page filed under the site. `code` is
 * the certificate serial number (the file name and page when none was read); `_id` is the FS251 record's.
 */
export const LocationAttachment = z.object({
  _id: objectId(),
  type: z.literal('certificate'),
  file: objectId().nullish(),
  code: z.string(),
});
export type LocationAttachment = z.infer<typeof LocationAttachment>;

/** saferp `LocationResponse`, with the relations erp-ocr has: the FS251 certificates filed under the site. */
export const LocationResponse = Location.extend({ attachments: z.array(LocationAttachment).optional() });
export type LocationResponse = z.infer<typeof LocationResponse>;

/** Sites of a contract; follows saferp `locationContract` with a separate count. */
export const locationContract = buildContract((c) =>
  c
    .prefix('/locations')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError),
    )
    .endpoints({
      createLocation: (e) =>
        e
          .method('POST')
          .summary('Add a site under a contractual location')
          .prepare((p) => p.body.json(LocationInit).annotate<[init: A]>())
          .parse((p) => p.success.object(201, Location)),

      countLocations: (e) =>
        e
          .method('GET')
          .summary("Count a contract's sites matching the filter")
          .path('/-/count')
          .prepare((p) => p.query(LocationFilter).annotate<[filter: A]>())
          .parse((p) => p.success.object(200, z.number().int())),

      getLocations: (e) =>
        e
          .method('GET')
          .summary("List a contract's sites")
          .prepare((p) => p.query(LocationQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, z.array(LocationResponse))),
    }),
);
