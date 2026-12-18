import { Certificate, Location, LocationType } from '@erp-ocr/schema';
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
 * saferp `Attachment` of type certificate, as far as the site list shows it: filed from an FS251 upload (`code` is
 * the serial number, `_id` the FS251 record's) or added with 新增 FS251.
 */
export const LocationAttachment = z.object({
  _id: objectId(),
  type: z.literal('certificate'),
  file: objectId().nullish(),
  code: z.string(),
});
export type LocationAttachment = z.infer<typeof LocationAttachment>;

/** saferp `LocationResponse`, with the relations erp-ocr has: the site's FS251 certificates. */
export const LocationResponse = Location.extend({ attachments: z.array(LocationAttachment).optional() });
export type LocationResponse = z.infer<typeof LocationResponse>;

/**
 * saferp `AttachmentResponse` fields the FS251 tab shows. erp-ocr adds `page` and `endPage`: a certificate filed from
 * an FS251 upload is on those pages of `file`, read from its FS251 record; an added certificate is its whole file,
 * without pages.
 */
export const LocationCertificateAttachment = z.object({
  _id: objectId(),
  code: z.string(),
  file: objectId(),
  fileType: z.enum(['pdf', 'image']).describe("saferp `AttachmentFileType`, from the upload's content type"),
  page: z.number().int().positive().nullable(),
  endPage: z.number().int().positive().nullable(),
  revision: z
    .number()
    .int()
    .nonnegative()
    .describe("saferp `Attachment.revision`: one more than the site's latest attachment when it was stored"),
  updatedAt: z.date(),
});
export type LocationCertificateAttachment = z.infer<typeof LocationCertificateAttachment>;

/** An FS251 certificate of a site, from saferp's `attachment` and `certificate` records. */
export const LocationCertificate = z.object({
  attachment: LocationCertificateAttachment,
  certificate: Certificate,
});
export type LocationCertificate = z.infer<typeof LocationCertificate>;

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

      getLocation: (e) =>
        e
          .method('GET')
          .summary('Get a site')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[id: A]>())
          .parse((p) => p.success.object(200, LocationResponse)),

      getLocationCertificates: (e) =>
        e
          .method('GET')
          .summary('List the FS251 certificates of a site, oldest first')
          .description(
            'erp-ocr only: those added to the site, as stored, and those filed from FS251 upload jobs, as read from the scans.',
          )
          .path('/:_id/certificates')
          .prepare((p) => p.param('_id', objectId()).annotate<[id: A]>())
          .parse((p) => p.success.object(200, z.array(LocationCertificate))),
    }),
);
