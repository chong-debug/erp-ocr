import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** The OCR subset of saferp `ServiceContract`, plus the location confirmation that gates FS251 matching. */
export const ServiceContract = z.object({
  _id: objectId(),
  jobNumber: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200).describe('Contract name'),
  locationsConfirmedAt: z.date().nullable().describe('Set when the contractual location list is confirmed'),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type ServiceContract = z.infer<typeof ServiceContract>;
