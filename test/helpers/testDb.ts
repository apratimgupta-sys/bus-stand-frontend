import { afterEach } from 'vitest';
import { openDb, type BusStandDb } from '@/db/client';
import type { OutboxRow } from '@/db/schema';

let counter = 0;
const opened: BusStandDb[] = [];

afterEach(async () => {
  for (const db of opened.splice(0)) {
    db.close();
    await db.delete();
  }
});

/** A database with a name of its own, deleted after the test. */
export function openTestDb(name = `test-${Date.now()}-${++counter}`): BusStandDb {
  const db = openDb(name);
  opened.push(db);
  return db;
}

export function fakeClock(startIso: string) {
  let t = new Date(startIso).getTime();
  return {
    now: () => new Date(t),
    set: (iso: string) => {
      t = new Date(iso).getTime();
    },
    advanceMs: (ms: number) => {
      t += ms;
    },
  };
}

/** Outbox rows oldest first (the real outbox API arrives in a later task). */
export const pending = (db: BusStandDb): Promise<OutboxRow[]> => db.outbox.orderBy('seq').toArray();

export const clearOutbox = (db: BusStandDb): Promise<void> => db.outbox.clear();

/**
 * What the sync step's remapId does to a merged bus or officer, reduced to what the repos rely on:
 * the old row is gone (or renamed) and kv holds old id -> canonical id.
 */
export async function mergeInto(db: BusStandDb, table: 'buses' | 'officers', oldId: string, newId: string): Promise<void> {
  const t = db[table] as typeof db.buses;
  const old = await t.get(oldId);
  const canonicalExists = (await t.get(newId)) !== undefined;
  await t.delete(oldId);
  if (old && !canonicalExists) await t.add({ ...old, id: newId });
  const field = table === 'buses' ? 'busId' : 'officerId';
  await db.entries.filter((e) => e[field] === oldId).modify({ [field]: newId });
  await db.kv.put({ key: `idAlias:${oldId}`, value: newId });
}
