import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp `QuotationApprovalRule`: who can approve a quotation, by its total. Unused by erp-ocr. */
export const QuotationApprovalRule = z.object({
  approverIds: z.array(objectId()).describe('User IDs who can approve'),
  minAmount: z.number().optional().describe('When itemsTotal >= minAmount, use this rule. Omit for default rule.'),
});
export type QuotationApprovalRule = z.infer<typeof QuotationApprovalRule>;

/**
 * saferp `ServiceContract`, field for field, plus the location confirmation that gates FS251 matching. erp-ocr writes
 * `groupId`, `jobNumber`, `name` and `locationsConfirmedAt`. saferp's other fields are kept for reading saferp's
 * contracts; erp-ocr does not use them, so they are optional here even where saferp requires them.
 */
export const ServiceContract = z.object({
  _id: objectId(),
  contractId: z.string().nullish(),
  name: z.string().nullish().describe('Contract name'),
  contractSummary: z.string().nullish().describe('Contract summary'),
  groupId: z.string(),
  jobNumber: z.string(),
  // Unused by erp-ocr: required by saferp.
  defaultRateBookId: objectId()
    .optional()
    .describe("The ID of the rate book used in this contract's quotation, invoice"),
  adjustmentRate: z.number().nullish(),
  discount: z.number().nullish(),
  // Unused by erp-ocr: required by saferp.
  equipmentListId: z.string().optional(),
  // Unused by erp-ocr: required by saferp.
  termsAndConditions: z.string().optional(),
  // Unused by erp-ocr: required by saferp.
  issuedBy: objectId().optional().describe("Organization's ID"),
  contractor: objectId().nullish().describe("Contractor's ID"),
  organization: objectId().nullish().describe("Organization's ID"),
  showHeadOfficeInQuotation: z.boolean().nullish(),
  showWorkshopInQuotation: z.boolean().nullish(),
  // Unused by erp-ocr: required by saferp.
  contractPeriod: z.array(z.array(z.date()).min(2).max(2)).optional(),
  quotationNoTemplate: z
    .string()
    .nullish()
    .describe(
      'Custom Handlebars template for quotation number generation, using {{jobNumber}}, {{seq}}, {{yy}}, {{mm}} tokens. When set, overrides useYear/useMonth-based generation.',
    ),
  quotationApprovalRules: z
    .array(QuotationApprovalRule)
    .nullish()
    .describe(
      'Rules for which users can approve quotations. Default rule has no minAmount; price-based rules apply when itemsTotal >= minAmount.',
    ),
  // erp-ocr addition, optional so saferp's contracts still parse.
  locationsConfirmedAt: z.date().nullish().describe('Set when the contractual location list is confirmed'),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type ServiceContract = z.infer<typeof ServiceContract>;
