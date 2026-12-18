/**
 * Gives sites (`locations`) saferp's `Location` shape (branch `main`, 2026-12-17). saferp requires `groupId`,
 * `description`, `addressRecord`, `inspectionSystemCode`, `closingPeriods`, `inspectionOpeningPeriods`,
 * `extraFields` and an `inspectionFrequency`, and keeps `organization` as the ID of an organization record. Missing
 * fields get the values saferp's `mergeFs251WithContractualLocation` writes; organization text typed in erp-ocr is
 * not an ID, so it is cleared and named in a note. Fields a site already has are left as they are.
 *
 * Self-contained: the shapes and helpers below are copies, frozen as they were on 2026-12-17.
 */
import type { Migration, MigrationContext } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { z } from 'zod';

// --- Frozen shapes ---------------------------------------------------------------------------------------------------

const LocationOld = z.looseObject({
  _id: z.instanceof(ObjectId),
  groupId: z.string().optional(),
  description: z.string().optional(),
  organization: z.union([z.instanceof(ObjectId), z.string()]).nullish(),
  addressRecord: z.array(z.unknown()).optional(),
  inspectionFrequency: z.enum(['Quarterly', 'Annually']).nullish(),
  inspectionSystemCode: z.array(z.number()).optional(),
  normalOpeningPeriods: z.array(z.unknown()).optional(),
  closingPeriods: z.array(z.unknown()).optional(),
  inspectionOpeningPeriods: z.array(z.unknown()).optional(),
  extraFields: z.looseObject({}).optional(),
});

export const LocationNew = z.looseObject({
  groupId: z.string(),
  description: z.string(),
  organization: z.instanceof(ObjectId).nullish(),
  addressRecord: z.array(z.unknown()),
  inspectionFrequency: z.enum(['Quarterly', 'Annually']),
  inspectionSystemCode: z.array(z.number()),
  normalOpeningPeriods: z.array(z.unknown()),
  closingPeriods: z.array(z.unknown()),
  inspectionOpeningPeriods: z.array(z.unknown()),
  extraFields: z.looseObject({}),
});

/** saferp's single group, erp-ocr's `DEFAULT_GROUP_ID` on 2026-12-17. */
const GROUP_ID = 'testGroupId';

// --- Frozen helpers --------------------------------------------------------------------------------------------------

const skipped = (what: string, _id: unknown, error: z.ZodError) =>
  `Skipped ${what} ${String(_id)}, not in the shape expected: ${z.prettifyError(error).replace(/\s*\n\s*/g, ' ')}`;

// --- Migration -------------------------------------------------------------------------------------------------------

/** In the runner's transaction: every call passes `session`. */
async function up(db: Db, { session }: MigrationContext) {
  const locations = db.collection('locations');
  let changedLocations = 0;
  const notes: string[] = [];

  for (const doc of await locations.find({}, { session }).toArray()) {
    const location = LocationOld.safeParse(doc);
    if (!location.success) {
      notes.push(skipped('location', doc._id, location.error));
      continue;
    }
    const site = location.data;
    const set: Record<string, unknown> = {
      ...(site.groupId === undefined && { groupId: GROUP_ID }),
      ...(site.description === undefined && { description: '' }),
      ...(typeof site.organization === 'string' && { organization: null }),
      ...(site.addressRecord === undefined && { addressRecord: [] }),
      ...(!site.inspectionFrequency && { inspectionFrequency: 'Annually' }),
      ...(site.inspectionSystemCode === undefined && { inspectionSystemCode: [] }),
      ...(site.normalOpeningPeriods === undefined && { normalOpeningPeriods: [] }),
      ...(site.closingPeriods === undefined && { closingPeriods: [] }),
      ...(site.inspectionOpeningPeriods === undefined && { inspectionOpeningPeriods: [] }),
      ...(site.extraFields === undefined && { extraFields: {} }),
    };
    // Only what is not migrated yet, so a second run changes nothing.
    if (!Object.keys(set).length) continue;
    LocationNew.parse({ ...site, ...set });
    if (typeof site.organization === 'string') {
      notes.push(`Cleared organization text "${site.organization}" of location ${String(site._id)}: not an ID.`);
    }
    await locations.updateOne({ _id: site._id }, { $set: set }, { session });
    changedLocations++;
  }

  const changed: Record<string, number> = {};
  if (changedLocations) changed['locations given saferp fields'] = changedLocations;
  return { changed, notes };
}

export default { up } satisfies Migration;
