import { z } from 'zod';

/** Field-level request validation detail. */
export const ReqValidationApiErrorDetail = z.strictObject({
  path: z.string(),
  message: z.string(),
});
export type ReqValidationApiErrorDetail = z.infer<typeof ReqValidationApiErrorDetail>;

export const ApiErrorDetails = z.record(z.string(), z.unknown());
export type ApiErrorDetails = z.infer<typeof ApiErrorDetails>;

/** Generic normalized error envelope used when parsing errors across service boundaries. */
export const ApiError = z.object({
  message: z.string(),
  code: z.string().min(1).optional(),
  details: ApiErrorDetails.optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** Generic HTTP errors have no application code and may carry structured metadata. */
export const GenericApiError = z
  .strictObject({
    message: z.string(),
    details: ApiErrorDetails.optional(),
  })
  .refine(({ details }) => !details || !('fields' in details), {
    message: 'details.fields is reserved for request validation errors.',
  });
export type GenericApiError = z.infer<typeof GenericApiError>;

/** Request validation errors use field details rather than an application code. */
export const ReqValidationApiError = z.strictObject({
  message: z.string(),
  details: z.strictObject({ fields: z.array(ReqValidationApiErrorDetail) }),
});
export type ReqValidationApiError = z.infer<typeof ReqValidationApiError>;
