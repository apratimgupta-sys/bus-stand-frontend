import type { Table, Transaction } from 'dexie';
import type { BusStandDb } from '@/db/client';
import { DUTY_OFFICER_KEY, ID_ALIAS_PREFIX, idAliasKey } from '@/db/kvKeys';
import { runTx } from '@/db/runTx';
import type { Bus, Entry, KvRow, Officer, OutboxKind, OutboxRow, Pass, Vehicle } from '@/db/schema';
import { enqueue } from '@/repos/outboxWrite';

/** The tables a transaction around `remapId` must hold. */
export const remapTables = (db: BusStandDb): Table[] => [
  db.buses,
  db.officers,
  db.entries,
  db.kv,
  db.outbox,
  db.vehicles,
  db.passes,
];

/** Outbox items oldest first (seq order), at most `limit`. */
export function pendingRows(db: BusStandDb, limit = Infinity): Promise<OutboxRow[]> {
  const ordered = db.outbox.orderBy('seq');
  return (Number.isFinite(limit) ? ordered.limit(limit) : ordered).toArray();
}

/** Counts one failed attempt on these items and keeps the error code (bookkeeping only). */
export async function noteFailure(db: BusStandDb, ids: string[], code: string): Promise<void> {
  if (ids.length === 0) return;
  await runTx(db, [db.outbox], async (tx) => {
    await tx
      .table<OutboxRow, string>('outbox')
      .where('id')
      .anyOf(ids)
      .modify((r) => {
        r.attempts += 1;
        r.lastError = code;
      });
  });
}

const ID_FIELDS: Record<OutboxKind, string[]> = {
  bus: ['id'],
  officer: ['id'],
  entryCreate: ['busId', 'officerId'],
  entryUpdate: ['busId', 'officerId'],
  entryVoid: ['officerId'],
  vehicle: ['id'],
  vehicleType: ['id', 'officerId'],
  passCreate: ['vehicleId', 'officerId'],
  passUpdate: ['vehicleId', 'officerId'],
  passVoid: ['officerId'],
};

/**
 * Rewrites a bus, officer or vehicle id to the server's canonical id everywhere on the device: the row
 * (dropped in favour of the canonical row when both exist; the canonical row is active again, as on the
 * server), entries, passes, every outbox payload and the on-duty officer, and records old -> canonical as an alias
 * (kv idAlias:<old>) for forms that still hold the old id. Runs inside the caller's rw transaction, which
 * must hold the tables of `remapTables`. Only IndexedDB work is awaited here.
 */
export async function remapId(tx: Transaction, oldId: string, newIdValue: string): Promise<void> {
  if (oldId === newIdValue) return;
  for (const name of ['buses', 'officers', 'vehicles'] as const) {
    const table = tx.table<Bus | Officer | Vehicle, string>(name);
    const old = await table.get(oldId);
    if (!old) continue;
    const canonical = await table.get(newIdValue);
    // A primary key cannot be changed in place: delete, then add under the new id (the unique key index
    // is free again once the old row is gone).
    await table.delete(oldId);
    if (canonical) await table.update(newIdValue, { isActive: true });
    else await table.add({ ...old, id: newIdValue });
  }

  const entries = tx.table<Entry, string>('entries');
  await entries.where('busId').equals(oldId).modify({ busId: newIdValue });
  await entries.filter((e) => e.officerId === oldId).modify({ officerId: newIdValue });
  // A pass keeps its own type and fee snapshots: only the ids move.
  const passes = tx.table<Pass, string>('passes');
  await passes.where('vehicleId').equals(oldId).modify({ vehicleId: newIdValue });
  await passes.filter((p) => p.officerId === oldId).modify({ officerId: newIdValue });

  const kv = tx.table<KvRow, string>('kv');
  const duty = await kv.get(DUTY_OFFICER_KEY);
  if (duty?.value === oldId) await kv.put({ key: DUTY_OFFICER_KEY, value: newIdValue });
  // Forms still holding the old id resolve it through this alias; older aliases follow it too.
  await kv
    .where('key')
    .startsWith(ID_ALIAS_PREFIX)
    .filter((r) => r.value === oldId)
    .modify({ value: newIdValue });
  await kv.put({ key: idAliasKey(oldId), value: newIdValue });

  const outbox = tx.table<OutboxRow, string>('outbox');
  await outbox.toCollection().modify((row) => {
    const payload = JSON.parse(row.payloadJson) as Record<string, unknown>;
    let changed = false;
    for (const f of ID_FIELDS[row.kind]) {
      if (payload[f] === oldId) {
        payload[f] = newIdValue;
        changed = true;
      }
    }
    if (changed) row.payloadJson = JSON.stringify(payload);
  });
}

/** The outbox as a small API (the phone app's createOutbox). New items come only from outboxWrite.enqueue. */
export function createOutbox(db: BusStandDb, now: () => Date = () => new Date()) {
  return {
    /** Adds one item in its own transaction (the repos enqueue inside theirs instead). */
    enqueue(kind: OutboxKind, payload: object): Promise<string> {
      return runTx(db, [db.outbox], (tx) => enqueue(tx, kind, payload, now));
    },

    /** Oldest first. */
    pending(limit: number): Promise<OutboxRow[]> {
      return pendingRows(db, limit);
    },

    count(): Promise<number> {
      return db.outbox.count();
    },

    async remove(ids: string[]): Promise<void> {
      if (ids.length === 0) return;
      await db.outbox.bulkDelete(ids);
    },

    noteFailure(ids: string[], code: string): Promise<void> {
      return noteFailure(db, ids, code);
    },

    /**
     * The server merged a local bus, officer or vehicle into an existing one: use the canonical id everywhere,
     * including payloads still waiting in the outbox.
     */
    remapId(oldId: string, newIdValue: string): Promise<void> {
      return runTx(db, remapTables(db), (tx) => remapId(tx, oldId, newIdValue));
    },
  };
}

export type Outbox = ReturnType<typeof createOutbox>;
