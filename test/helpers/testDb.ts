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

/** Outbox rows oldest first. */
export const pending = (db: BusStandDb): Promise<OutboxRow[]> => db.outbox.orderBy('seq').toArray();

export const clearOutbox = (db: BusStandDb): Promise<void> => db.outbox.clear();
