import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

/** saferp `ContractualLocation` without groups, address, geometry and recipients. */
export const ContractualLocation = z.object({
  _id: objectId(),
  contract: objectId(),
  contractualCode: z.string(),
  contractualName: z.string(),
  department: z.string().nullish(),
  region: z.string(),
  district: z.string().nullish(),
  structureNumber: z.string().nullish(),
  ocrJobId: z.string().describe('The tender job whose draft produced this location'),
  sourcePage: z.string(),
  warnings: z.array(z.string()),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type ContractualLocation = z.infer<typeof ContractualLocation>;
