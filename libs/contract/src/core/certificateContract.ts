import { Certificate, DefectItem, InspectionItem, InstallationWorkItem } from '@erp-ocr/schema';
import { A, blob, buildContract, serializable } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { EJSON } from 'bson';
import { z } from 'zod';

import { CoreApiError } from './errors';

/**
 * saferp `CertificateInitFields`: the certificate to add, sent as EJSON in the `data` form field, for one site
 * (`location`). `code` is the attachment's code, unique in the site's group. As other erp-ocr form fields,
 * `updateLocationFs251Deadline` is the text `true` or `false`; with `true` the site takes the certificate's expiry
 * date as its FS251 expiry date.
 */
export const CertificateInitFields = z.object({
  data: serializable(
    Certificate.omit({ _id: true, createdAt: true, updatedAt: true, attachment: true }).extend({
      location: objectId(),
      code: z.string().trim().min(1).max(200),
      remark: z.string().max(2000).nullish(),
      inspectionItems: z.array(InspectionItem),
      predecessor: z.boolean().optional(),
    }),
    { forward: EJSON.stringify, backward: EJSON.parse },
  ),
  updateLocationFs251Deadline: z.enum(['true', 'false']).default('false'),
});
export type CertificateInitFields = z.infer<typeof CertificateInitFields>;

/**
 * What tesseract read from every page of an uploaded FS251, to fill the add dialog for a person to check: saferp's certificate
 * dates and Parts 1–3, and what saferp stores as organization and contact IDs, as printed. erp-ocr only.
 */
export const CertificateReading = z.object({
  /** The first page a serial number or a Part 1–3 row was read on. Null when none was. */
  page: z.number().int().positive().nullable(),
  serialNumber: z.string().nullable(),
  /** The earliest Part 1 completion date, as saferp dates a certificate, and a year less a day after it. */
  issuedAt: z.date().nullable(),
  deadlineAt: z.date().nullable(),
  inspectionItems: z.array(InspectionItem),
  installationWorks: z.array(InstallationWorkItem),
  defects: z.array(DefectItem),
  contractorName: z.string().nullable(),
  signatoryName: z.string().nullable(),
  /** The signing date as printed. */
  signingDate: z.string().nullable(),
  warnings: z.array(z.string()),
});
export type CertificateReading = z.infer<typeof CertificateReading>;

/**
 * saferp's `certificateContract`, for the 新增 FS251 dialog. erp-ocr has one group, so the route has no `groupId`;
 * the certificate takes its site's.
 */
export const certificateContract = buildContract((c) =>
  c
    .prefix('/certificates')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError)
        .error.object(409, CoreApiError)
        .error.object(413, CoreApiError),
    )
    .endpoints({
      createCertificate: (e) =>
        e
          .method('POST')
          .summary('Add an FS251 certificate to a site, with its file')
          .prepare((p) =>
            p
              ._()
              .body.formData.fields(CertificateInitFields)
              .body.formData.files(z.object({ file: blob() }))
              .annotate<[certificateInitFields: A, certificateInitFiles: A]>(),
          )
          .parse((p) => p.success.object(201, Certificate)),

      readCertificate: (e) =>
        e
          .method('POST')
          .summary('Read an FS251 file with local OCR, to fill the add dialog')
          .description(
            'erp-ocr only. Reads every page with tesseract while the request waits, about 30–70 seconds a page.',
          )
          .path('/-/read')
          .prepare((p) =>
            p
              ._()
              .body.formData.files(z.object({ file: blob() }))
              .annotate<[files: A]>(),
          )
          .parse((p) => p.success.object(200, CertificateReading)),
    }),
);
