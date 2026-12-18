/**
 * Renames the collections erp-ocr shares with saferp to saferp's names, so either app can read the other's records:
 * `locations` → `location`, `contractualLocations` → `contractualLocation`, `draftContractualLocations` →
 * `draftContractualLocation`, `serviceContracts` → `serviceContract`, and the uploads `userFiles` → `userFile` with
 * their GridFS bucket `userFiles.bucket` → `userFile.bucket` (2026-12-18). Documents and indexes move unchanged.
 *
 * A target an app server created empty at startup is replaced. A collection is left alone, with a note, when its
 * target already holds documents.
 *
 * Self-contained: the names below are frozen as they were on 2026-12-18.
 */
import type { Migration, MigrationContext } from '@erp-ocr/migrate';
import type { Db } from 'mongodb';

// --- Frozen names ----------------------------------------------------------------------------------------------------

export const RENAMES = [
  ['locations', 'location'],
  ['contractualLocations', 'contractualLocation'],
  ['draftContractualLocations', 'draftContractualLocation'],
  ['serviceContracts', 'serviceContract'],
  ['userFiles', 'userFile'],
  ['userFiles.bucket.files', 'userFile.bucket.files'],
  ['userFiles.bucket.chunks', 'userFile.bucket.chunks'],
] as const;

// --- Migration -------------------------------------------------------------------------------------------------------

/**
 * Without a transaction: collections cannot be renamed in one. Each rename is whole or not done, and a rerun skips
 * those done, so it is safe to resume; a dry run only reports.
 */
async function up(db: Db, { dryRun }: MigrationContext) {
  const changed: Record<string, number> = {};
  const notes: string[] = [];
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name));
  for (const [from, to] of RENAMES) {
    if (!names.has(from)) continue;
    const documents = await db.collection(from).countDocuments();
    if (names.has(to) && (await db.collection(to).findOne({}, { projection: { _id: 1 } }))) {
      notes.push(`Left ${from} (${documents} documents): ${to} already holds documents; merge them by hand.`);
      continue;
    }
    if (!dryRun) await db.renameCollection(from, to, { dropTarget: names.has(to) });
    changed[`${from} renamed to ${to} (documents)`] = documents;
  }
  return { changed, notes };
}

export default { up, transaction: false } satisfies Migration;
