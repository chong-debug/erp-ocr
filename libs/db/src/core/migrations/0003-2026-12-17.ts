/**
 * Stores adopted contractual locations (`contractualLocations`) as saferp stores `contractualLocation` (branch `main`,
 * 2026-12-17). An adopted location is accepted, so the tender's provenance (`ocrJobId`, `sourcePage`, `warnings`)
 * is removed: it stays on the draft it was adopted from. saferp's `mailTo`/`mailCc` are contact IDs and its default
 * teams team IDs; printed emails and team names are not, so they are cleared (also kept on the draft) and named in a
 * note. Missing saferp fields are added (`groupId`, `serviceReport`, `addressRecord`, address lines 2 and 3), and
 * the fields are stored in saferp's order with empty optional ones as null.
 *
 * Self-contained: the shapes and helpers below are copies, frozen as they were on 2026-12-17.
 */
import type { Migration, MigrationContext } from '@erp-ocr/migrate';
import { Db, ObjectId } from 'mongodb';
import { z } from 'zod';

// --- Frozen shapes ---------------------------------------------------------------------------------------------------

const ContractualLocationOld = z.looseObject({
  _id: z.instanceof(ObjectId),
  contract: z.instanceof(ObjectId),
  contractualCode: z.string(),
  contractualName: z.string(),
  region: z.string(),
  address: z.looseObject({ address1: z.string(), chiAddress1: z.string() }).optional(),
  mailTo: z.array(z.union([z.instanceof(ObjectId), z.string()])).optional(),
  mailCc: z.array(z.union([z.instanceof(ObjectId), z.string()])).optional(),
  defaultInspectionTeam: z.union([z.instanceof(ObjectId), z.string()]).nullish(),
  defaultEmergencyCallTeam: z.union([z.instanceof(ObjectId), z.string()]).nullish(),
});

export const ContractualLocationNew = z.strictObject({
  _id: z.instanceof(ObjectId),
  groupId: z.string(),
  contract: z.instanceof(ObjectId),
  serviceReport: z.instanceof(ObjectId).nullable(),
  contractualCode: z.string(),
  contractualName: z.string(),
  department: z.string().nullable(),
  address: z.strictObject({
    address1: z.string(),
    address2: z.string().nullable(),
    address3: z.string().nullable(),
    chiAddress1: z.string(),
    chiAddress2: z.string().nullable(),
    chiAddress3: z.string().nullable(),
  }),
  addressRecord: z.array(z.unknown()),
  region: z.string(),
  geometry: z.unknown(),
  mailTo: z.array(z.instanceof(ObjectId)),
  mailCc: z.array(z.instanceof(ObjectId)),
  defaultEmergencyCallTeam: z.instanceof(ObjectId).nullable(),
  defaultInspectionTeam: z.instanceof(ObjectId).nullable(),
  createdAt: z.date().optional(),
  updatedAt: z.date().optional(),
});

/** saferp's single group, erp-ocr's `DEFAULT_GROUP_ID` on 2026-12-17. */
const GROUP_ID = 'testGroupId';

// --- Frozen helpers --------------------------------------------------------------------------------------------------

const skipped = (what: string, _id: unknown, error: z.ZodError) =>
  `Skipped ${what} ${String(_id)}, not in the shape expected: ${z.prettifyError(error).replace(/\s*\n\s*/g, ' ')}`;

type Doc = Record<string, unknown>;
const ids = (values: readonly unknown[] | undefined) => (values ?? []).filter((v) => v instanceof ObjectId);
const id = (value: unknown) => (value instanceof ObjectId ? value : null);

/** The document as saferp stores it, from what the old one holds. */
function stored(doc: Doc): Doc {
  const address = (doc['address'] ?? { address1: '', chiAddress1: '' }) as Doc;
  return {
    _id: doc['_id'],
    groupId: doc['groupId'] || GROUP_ID,
    contract: doc['contract'],
    serviceReport: id(doc['serviceReport']),
    contractualCode: doc['contractualCode'],
    contractualName: doc['contractualName'],
    department: doc['department'] ?? null,
    address: {
      address1: address['address1'],
      address2: address['address2'] ?? null,
      address3: address['address3'] ?? null,
      chiAddress1: address['chiAddress1'],
      chiAddress2: address['chiAddress2'] ?? null,
      chiAddress3: address['chiAddress3'] ?? null,
    },
    addressRecord: Array.isArray(doc['addressRecord']) ? doc['addressRecord'] : [],
    region: doc['region'],
    geometry: doc['geometry'] ?? null,
    mailTo: ids(doc['mailTo'] as unknown[] | undefined),
    mailCc: ids(doc['mailCc'] as unknown[] | undefined),
    defaultEmergencyCallTeam: id(doc['defaultEmergencyCallTeam']),
    defaultInspectionTeam: id(doc['defaultInspectionTeam']),
    ...('createdAt' in doc && { createdAt: doc['createdAt'] }),
    ...('updatedAt' in doc && { updatedAt: doc['updatedAt'] }),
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

/** Printed values that are not saferp IDs, and are cleared. */
function clearedText(doc: z.infer<typeof ContractualLocationOld>): string[] {
  const text = (values: readonly unknown[] | undefined) =>
    (values ?? []).filter((v): v is string => typeof v === 'string');
  return [
    ...text(doc.mailTo).map((email) => `mailTo ${email}`),
    ...text(doc.mailCc).map((email) => `mailCc ${email}`),
    ...(typeof doc.defaultInspectionTeam === 'string' ? [`defaultInspectionTeam ${doc.defaultInspectionTeam}`] : []),
    ...(typeof doc.defaultEmergencyCallTeam === 'string'
      ? [`defaultEmergencyCallTeam ${doc.defaultEmergencyCallTeam}`]
      : []),
  ];
}

// --- Migration -------------------------------------------------------------------------------------------------------

/** In the runner's transaction: every call passes `session`. */
async function up(db: Db, { session }: MigrationContext) {
  const locations = db.collection('contractualLocations');
  let changedLocations = 0;
  const notes: string[] = [];

  for (const doc of await locations.find({}, { session }).toArray()) {
    const location = ContractualLocationOld.safeParse(doc);
    if (!location.success) {
      notes.push(skipped('contractual location', doc._id, location.error));
      continue;
    }
    const replacement = stored(doc);
    // Only what is not migrated yet, so a second run changes nothing.
    if (JSON.stringify(layout(replacement)) === JSON.stringify(layout(doc))) continue;
    ContractualLocationNew.parse(replacement);
    const cleared = clearedText(location.data);
    if (cleared.length) {
      notes.push(
        `Cleared ${cleared.join(', ')} of contractual location ${String(location.data._id)}: not saferp IDs; the draft keeps them.`,
      );
    }
    await locations.replaceOne({ _id: location.data._id }, replacement, { session });
    changedLocations++;
  }

  const changed: Record<string, number> = {};
  if (changedLocations) changed['contractual locations stored as saferp'] = changedLocations;
  return { changed, notes };
}

export default { up } satisfies Migration;
