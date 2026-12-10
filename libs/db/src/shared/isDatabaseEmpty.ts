import type { Db } from 'mongodb';

/** Whether a database has no application data, ignoring system collections and migration bookkeeping. */
export async function isDatabaseEmpty(db: Db): Promise<boolean> {
  const names = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of names) {
    if (name.startsWith('system.') || name === '_migrations') continue;
    if (await db.collection(name).findOne({}, { projection: { _id: 1 } })) return false;
  }
  return true;
}
