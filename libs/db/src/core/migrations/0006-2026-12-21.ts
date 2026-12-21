/**
 * Stores uploads (`userFile`) and service contracts (`serviceContract`) as saferp does, so saferp can read them
 * (branch `main`, 2026-12-21):
 *
 * - An upload of erp-ocr's own types takes saferp's `FileType`: `Fs251Document` becomes `CertificateSignatureImage`,
 *   as saferp stores FS251 PDFs, and `TenderDocument` becomes `AttachmentFile`. It gets saferp's `groupId`, and its
 *   `uploadedBy` user ID is stored as hex text, as saferp types it.
 * - A contract without `groupId` gets saferp's group.
 *
 * `groupId` is written where saferp's documents hold it: before `type` in an upload, before `jobNumber` in a contract.
 * Other uploads and contracts are left as they are.
 *
 * Self-contained: the shapes and helpers below are copies, frozen as they were on 2026-12-21.
 */
import type { Migration, MigrationContext } from '@erp-ocr/migrate';
import { Db, type Document, ObjectId } from 'mongodb';
import { z } from 'zod';

// --- Frozen shapes ---------------------------------------------------------------------------------------------------

/** The single group erp-ocr's records belong to. */
const GROUP_ID = 'testGroupId';

/** erp-ocr's file types before this migration, and the saferp `FileType` each becomes. */
export const FILE_TYPES = { Fs251Document: 'CertificateSignatureImage', TenderDocument: 'AttachmentFile' } as const;

const OldUpload = z.looseObject({
  _id: z.instanceof(ObjectId),
  type: z.enum(['Fs251Document', 'TenderDocument']),
  groupId: z.string().nullish(),
  uploadedBy: z.union([z.instanceof(ObjectId), z.string()]).nullish(),
});

export const NewUpload = z.looseObject({
  _id: z.instanceof(ObjectId),
  groupId: z.string(),
  type: z.enum(['CertificateSignatureImage', 'AttachmentFile']),
  uploadedBy: z.string().nullish(),
});

const OldContract = z.looseObject({ _id: z.instanceof(ObjectId), jobNumber: z.string() });

export const NewContract = z.looseObject({ _id: z.instanceof(ObjectId), groupId: z.string(), jobNumber: z.string() });

// --- Frozen helpers --------------------------------------------------------------------------------------------------

const skipped = (what: string, _id: unknown, error: z.ZodError) =>
  `Skipped ${what} ${String(_id)}, not in the shape expected: ${z.prettifyError(error).replace(/\s*\n\s*/g, ' ')}`;

/** The document with `fields` set, and `groupId` moved or added just before the field `before`. */
function withGroupId(doc: Document, groupId: string, before: string, fields: Document = {}): Document {
  const result: Document = {};
  for (const [key, value] of Object.entries({ ...doc, ...fields })) {
    if (key === 'groupId') continue;
    if (key === before) result['groupId'] = groupId;
    result[key] = value;
  }
  result['groupId'] ??= groupId;
  return result;
}

// --- Migration -------------------------------------------------------------------------------------------------------

/** In the runner's transaction: every call passes `session`. */
async function up(db: Db, { session }: MigrationContext) {
  const notes: string[] = [];

  const uploads = db.collection('userFile');
  let changedUploads = 0;
  // Only uploads still of erp-ocr's types, so a second run changes nothing.
  for (const doc of await uploads.find({ type: { $in: Object.keys(FILE_TYPES) } }, { session }).toArray()) {
    const upload = OldUpload.safeParse(doc);
    if (!upload.success) {
      notes.push(skipped('upload', doc._id, upload.error));
      continue;
    }
    const { type, groupId, uploadedBy } = upload.data;
    const replacement = withGroupId(doc, groupId ?? GROUP_ID, 'type', {
      type: FILE_TYPES[type],
      ...(uploadedBy instanceof ObjectId && { uploadedBy: uploadedBy.toHexString() }),
    });
    // Validated, but written as built: parsing would move the declared keys first.
    NewUpload.parse(replacement);
    await uploads.replaceOne({ _id: upload.data._id }, replacement, { session });
    changedUploads++;
  }

  const contracts = db.collection('serviceContract');
  let changedContracts = 0;
  for (const doc of await contracts.find({ groupId: { $exists: false } }, { session }).toArray()) {
    const contract = OldContract.safeParse(doc);
    if (!contract.success) {
      notes.push(skipped('service contract', doc._id, contract.error));
      continue;
    }
    const replacement = withGroupId(doc, GROUP_ID, 'jobNumber');
    NewContract.parse(replacement);
    await contracts.replaceOne({ _id: contract.data._id }, replacement, { session });
    changedContracts++;
  }

  const changed: Record<string, number> = {};
  if (changedUploads) changed["uploads given saferp's file type and group"] = changedUploads;
  if (changedContracts) changed["service contracts given saferp's group"] = changedContracts;
  return { changed, notes };
}

export default { up } satisfies Migration;
