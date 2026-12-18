/**
 * Stores on each site (`locations`) what it lacks from its contractual location (`contractualLocations`, same
 * `contract` and `contractualCode`), as erp-ocr inherits it from 2026-12-17: contractual name, region, division (from
 * the contractual location's `department`), Chinese address line 1, geometry and the default inspection and emergency
 * call teams. Values the site has are kept. Fields are set in place, so saferp's key order is kept.
 *
 * Self-contained: the shapes and rules below are copies, frozen as they were on 2026-12-17.
 */
import type { Migration, MigrationContext } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { z } from 'zod';

// --- Frozen shapes ---------------------------------------------------------------------------------------------------

const Site = z.looseObject({
  _id: z.instanceof(ObjectId),
  contract: z.instanceof(ObjectId),
  contractualCode: z.string(),
  contractualName: z.string().nullish(),
  region: z.string().nullish(),
  division: z.string().nullish(),
  address: z.looseObject({ chiAddress1: z.string().nullish() }),
  geometry: z.unknown(),
  defaultInspectionTeam: z.instanceof(ObjectId).nullish(),
  defaultEmergencyCallTeam: z.instanceof(ObjectId).nullish(),
});

const Parent = z.looseObject({
  contract: z.instanceof(ObjectId),
  contractualCode: z.string(),
  contractualName: z.string().nullish(),
  region: z.string().nullish(),
  department: z.string().nullish(),
  address: z.looseObject({ chiAddress1: z.string().nullish() }).nullish(),
  geometry: z.unknown(),
  defaultInspectionTeam: z.instanceof(ObjectId).nullish(),
  defaultEmergencyCallTeam: z.instanceof(ObjectId).nullish(),
});

// --- Frozen helpers --------------------------------------------------------------------------------------------------

const skipped = (what: string, _id: unknown, error: z.ZodError) =>
  `Skipped ${what} ${String(_id)}, not in the shape expected: ${z.prettifyError(error).replace(/\s*\n\s*/g, ' ')}`;

const keyOf = (contract: ObjectId, code: string) => `${contract.toHexString()} ${code}`;

/** What the site lacks and its contractual location has, by the path to set. */
function inherited(site: z.infer<typeof Site>, parent: z.infer<typeof Parent>) {
  const set: Record<string, unknown> = {};
  if (!site.contractualName && parent.contractualName) set['contractualName'] = parent.contractualName;
  if (!site.region && parent.region) set['region'] = parent.region;
  if (!site.division && parent.department) set['division'] = parent.department;
  if (!site.address.chiAddress1 && parent.address?.chiAddress1) set['address.chiAddress1'] = parent.address.chiAddress1;
  if (site.geometry == null && parent.geometry != null) set['geometry'] = parent.geometry;
  if (!site.defaultInspectionTeam && parent.defaultInspectionTeam) {
    set['defaultInspectionTeam'] = parent.defaultInspectionTeam;
  }
  if (!site.defaultEmergencyCallTeam && parent.defaultEmergencyCallTeam) {
    set['defaultEmergencyCallTeam'] = parent.defaultEmergencyCallTeam;
  }
  return set;
}

// --- Migration -------------------------------------------------------------------------------------------------------

/** In the runner's transaction: every call passes `session`. */
async function up(db: Db, { session }: MigrationContext) {
  const notes: string[] = [];
  const parents = new Map<string, z.infer<typeof Parent>>();
  for (const doc of await db.collection('contractualLocations').find({}, { session }).toArray()) {
    const parent = Parent.safeParse(doc);
    if (!parent.success) {
      notes.push(skipped('contractual location', doc._id, parent.error));
      continue;
    }
    parents.set(keyOf(parent.data.contract, parent.data.contractualCode), parent.data);
  }

  const sites = db.collection('locations');
  let changedSites = 0;
  for (const doc of await sites.find({}, { session }).toArray()) {
    const site = Site.safeParse(doc);
    if (!site.success) {
      notes.push(skipped('site', doc._id, site.error));
      continue;
    }
    const parent = parents.get(keyOf(site.data.contract, site.data.contractualCode));
    if (!parent) continue;
    const set = inherited(site.data, parent);
    // Only what is not inherited yet, so a second run changes nothing.
    if (!Object.keys(set).length) continue;
    await sites.updateOne({ _id: site.data._id }, { $set: set }, { session });
    changedSites++;
  }

  const changed: Record<string, number> = {};
  if (changedSites) changed['sites given their contractual location fields'] = changedSites;
  return { changed, notes };
}

export default { up } satisfies Migration;
