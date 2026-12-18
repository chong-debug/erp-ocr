import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp `InspectionItem`: a row of FS251 Part 1, Annual Maintenance. */
export const InspectionItem = z.object({
  code: z.number().nullable(),
  typeOfFSI: z.string().nullable(),
  location: z.string().nullable(),
  commentOnCondition: z.string().nullable(),
  completionDate: z.date().nullable(),
  dueDate: z.date().nullable(),
});
export type InspectionItem = z.infer<typeof InspectionItem>;

/** saferp `InstallationWorkItem`: a row of FS251 Part 2, Installation / Modification / Repair / Inspection works. */
export const InstallationWorkItem = z.object({
  code: z.number().nullable(),
  typeOfFSI: z.string().nullable(),
  location: z.string().nullable(),
  natureOfWork: z.string().nullable(),
  commentOnCondition: z.string().nullable(),
  completionDate: z.date().nullable(),
});
export type InstallationWorkItem = z.infer<typeof InstallationWorkItem>;

/** saferp `DefectItem`: a row of FS251 Part 3, Defects. */
export const DefectItem = z.object({
  code: z.number().nullable(),
  typeOfFSI: z.string().nullable(),
  location: z.string().nullable(),
  outstandingDefects: z.string().nullable(),
  commentOnDefects: z.string().nullable(),
});
export type DefectItem = z.infer<typeof DefectItem>;

/**
 * saferp `Certificate`, field for field: an FS251 certificate's dates and Parts 1–3, belonging to an attachment.
 * Issuer, signatory and signature image are saferp organization, contact and file IDs.
 */
export const Certificate = z.object({
  _id: objectId(),
  attachment: objectId(),
  inspectionItems: z.array(InspectionItem).nullish(),
  installationWorks: z.array(InstallationWorkItem).nullish(),
  defects: z.array(DefectItem).nullish(),
  signatureImageId: objectId().describe("UserFile's ID").nullish(),
  issueBy: objectId().describe("Organization's ID").nullish(),
  issuedAt: z.date().nullish(),
  deadlineAt: z.date().nullish(),
  signedBy: objectId().describe("Contact Person's ID").nullish(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Certificate = z.infer<typeof Certificate>;
