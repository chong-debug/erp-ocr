/**
 * Stores sites (`locations`) as saferp stores `location` documents (branch `main`, 2026-12-17): saferp's fields in
 * its schema's order, and empty optional fields as null rather than absent (`organization`, `division`, `region`,
 * the address's lines 2 and 3, `contacts`, the default teams, `assignedAt`, `fs251DeadlineAt`). Values are not
 * changed. Fields saferp does not have are kept, after its own and before the timestamps.
 *
 * Self-contained: the shapes and helpers below are copies, frozen as they were on 2026-12-17.
 */
import type { Migration, MigrationContext } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { z } from 'zod';

// --- Frozen shapes ---------------------------------------------------------------------------------------------------

/** A site after migration 0001: saferp's required fields are there. */
const LocationOld = z.looseObject({
  _id: z.instanceof(ObjectId),
  contract: z.instanceof(ObjectId),
  groupId: z.string(),
  description: z.string(),
  remarks: z.string(),
  address: z.looseObject({ address1: z.string(), chiAddress1: z.string() }),
  addressRecord: z.array(z.unknown()),
  inspectionFrequency: z.enum(['Quarterly', 'Annually']),
  inspectionSystemCode: z.array(z.number()),
  normalOpeningPeriods: z.array(z.unknown()),
  closingPeriods: z.array(z.unknown()),
  inspectionOpeningPeriods: z.array(z.unknown()),
  extraFields: z.looseObject({}),
});

/** saferp `Location` keys in its schema's order; `nullable` ones are stored as null when empty. */
const LOCATION_KEYS: readonly { key: string; nullable: boolean }[] = [
  { key: '_id', nullable: false },
  { key: 'contract', nullable: false },
  { key: 'groupId', nullable: false },
  { key: 'name', nullable: true },
  { key: 'type', nullable: true },
  { key: 'contractualName', nullable: true },
  { key: 'contractualCode', nullable: true },
  { key: 'description', nullable: false },
  { key: 'remarks', nullable: false },
  { key: 'organization', nullable: true },
  { key: 'division', nullable: true },
  { key: 'region', nullable: true },
  { key: 'address', nullable: false },
  { key: 'addressRecord', nullable: false },
  { key: 'geometry', nullable: true },
  { key: 'inspectionFrequency', nullable: false },
  { key: 'inspectionSystemCode', nullable: false },
  { key: 'normalOpeningPeriods', nullable: false },
  { key: 'closingPeriods', nullable: false },
  { key: 'inspectionOpeningPeriods', nullable: false },
  { key: 'contacts', nullable: true },
  { key: 'defaultInspectionTeam', nullable: true },
  { key: 'defaultEmergencyCallTeam', nullable: true },
  { key: 'extraFields', nullable: false },
  { key: 'assignedAt', nullable: true },
  { key: 'fs251DeadlineAt', nullable: true },
];
const TIMESTAMP_KEYS = ['createdAt', 'updatedAt'];
const ADDRESS_KEYS = ['address1', 'address2', 'address3', 'chiAddress1', 'chiAddress2', 'chiAddress3'];
const REQUIRED_ADDRESS_KEYS = new Set(['address1', 'chiAddress1']);

export const LocationNew = LocationOld.extend({
  organization: z.instanceof(ObjectId).nullable(),
  division: z.string().nullable(),
  region: z.string().nullable(),
  contacts: z.instanceof(ObjectId).nullable(),
  defaultInspectionTeam: z.instanceof(ObjectId).nullable(),
  defaultEmergencyCallTeam: z.instanceof(ObjectId).nullable(),
  assignedAt: z.date().nullable(),
  fs251DeadlineAt: z.date().nullable(),
  address: z.object({
    address1: z.string(),
    address2: z.string().nullable(),
    address3: z.string().nullable(),
    chiAddress1: z.string(),
    chiAddress2: z.string().nullable(),
    chiAddress3: z.string().nullable(),
  }),
});

// --- Frozen helpers --------------------------------------------------------------------------------------------------

const skipped = (what: string, _id: unknown, error: z.ZodError) =>
  `Skipped ${what} ${String(_id)}, not in the shape expected: ${z.prettifyError(error).replace(/\s*\n\s*/g, ' ')}`;

type Doc = Record<string, unknown>;

/** The document with keys in saferp's order and empty optional fields as null. */
function ordered(doc: Doc): Doc {
  const address = doc['address'] as Doc;
  const orderedAddress: Doc = Object.fromEntries(
    ADDRESS_KEYS.map((key) => [key, address[key] ?? (REQUIRED_ADDRESS_KEYS.has(key) ? address[key] : null)]),
  );
  const known = new Set([...LOCATION_KEYS.map(({ key }) => key), ...TIMESTAMP_KEYS]);
  return {
    ...Object.fromEntries(
      LOCATION_KEYS.map(({ key, nullable }) => [
        key,
        key === 'address' ? orderedAddress : nullable ? (doc[key] ?? null) : doc[key],
      ]),
    ),
    ...Object.fromEntries(Object.entries(doc).filter(([key]) => !known.has(key))),
    ...Object.fromEntries(TIMESTAMP_KEYS.filter((key) => key in doc).map((key) => [key, doc[key]])),
  };
}

/** Keys in order, at every level, with null told apart from absent. */
const layout = (value: unknown): unknown =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !(value instanceof Date) &&
  !(value instanceof ObjectId)
    ? Object.entries(value).map(([key, inner]) => [key, inner === null ? null : layout(inner)])
    : 0;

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
    const replacement = ordered(doc);
    // Only what is not migrated yet, so a second run changes nothing.
    if (JSON.stringify(layout(replacement)) === JSON.stringify(layout(doc))) continue;
    LocationNew.parse(replacement);
    await locations.replaceOne({ _id: location.data._id }, replacement, { session });
    changedLocations++;
  }

  const changed: Record<string, number> = {};
  if (changedLocations) changed['locations stored in saferp order'] = changedLocations;
  return { changed, notes };
}

export default { up } satisfies Migration;
