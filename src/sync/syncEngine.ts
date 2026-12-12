import type { Table, Transaction } from 'dexie';
import { ApiError, NetworkError, type ApiClient } from '@/api/apiClient';
import { addDays } from '@/core/businessDate';
import { nameKey, regKey } from '@/core/keys';
import { isShift, shiftOf } from '@/core/shift';
import type { BusStandDb } from '@/db/client';
import { SERVER_CLOCK_OFFSET_KEY } from '@/db/kvKeys';
import { runTx } from '@/db/runTx';
import type {
  Bus,
  Entry,
  FeeRow,
  KvRow,
  Officer,
  OutboxKind,
  OutboxRow,
  Pass,
  Vehicle,
  VehicleType,
} from '@/db/schema';
import { useSessionStore, type SessionState } from '@/state/session';
import { withSyncLock, type SyncLock } from './lock';
import { noteFailure, pendingRows, remapId, remapTables } from './outbox';
import type {
  PullResponse,
  PullVehicle,
  PushRequest,
  PushResponse,
  PushResult,
  ServerEntry,
  ServerPass,
  SyncOutcome,
  SyncOutcomeKind,
} from './types';

/** Outbox items per push request (the server takes at most 500). */
export const PUSH_CHUNK = 200;

const ENTRY_KINDS: readonly OutboxKind[] = ['entryCreate', 'entryUpdate', 'entryVoid'];
const STATUSES = new Set(['accepted', 'duplicate', 'merged', 'rejected']);
const isEntryKind = (k: OutboxKind) => ENTRY_KINDS.includes(k);
const PASS_KINDS: readonly OutboxKind[] = ['passCreate', 'passUpdate', 'passVoid'];
const isPassKind = (k: OutboxKind) => PASS_KINDS.includes(k);
/** Kinds whose item is a master record the server may merge into another id. */
const isMasterKind = (k: OutboxKind) => k === 'bus' || k === 'officer' || k === 'vehicle';

/** The server answered 2xx with something that does not fit the contract: retried later, nothing applied. */
const badResponse = (detail: string) => new ApiError(200, 'BAD_RESPONSE', detail);

const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isBusType = (v: unknown) => v === 1 || v === 2;
const isText = (v: unknown): v is string => typeof v === 'string';
const isDate = (v: unknown): v is string => isText(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Money and counts must be integers (paise), and bus types 1 or 2, before anything is stored. */
function checkServerEntry(e: unknown, where: string): void {
  const x = e as Partial<ServerEntry> | null;
  if (!x || typeof x.id !== 'string' || !isInt(x.tickets) || !isInt(x.amountPaise) || !isBusType(x.busTypeSnapshot)) {
    throw badResponse(`${where}: entry has a bad id, tickets, amountPaise or busTypeSnapshot`);
  }
  if (x.shift != null && !isShift(x.shift)) throw badResponse(`${where}: entry has a bad shift`);
}

/** Fee in integer paise, a known shift, and the ids and dates a pass is stored under. */
function checkServerPass(p: unknown, where: string): void {
  const x = p as Partial<ServerPass> | null;
  if (
    !x ||
    !isText(x.id) ||
    (x.vehicleId !== null && !isText(x.vehicleId)) ||
    !isText(x.vehicleTypeId) ||
    !isText(x.officerId) ||
    !isInt(x.feePaise) ||
    !isShift(x.shift) ||
    !isDate(x.businessDate) ||
    !isText(x.deviceCreatedAt)
  ) {
    throw badResponse(`${where}: pass has a bad id, feePaise, shift, businessDate or deviceCreatedAt`);
  }
}

export interface SyncEngineDeps {
  db: BusStandDb;
  api: ApiClient;
  deviceId: () => string | Promise<string>;
  /** Default: `navigator.onLine`; only a definite "offline" counts. */
  isOnline?: () => Promise<boolean>;
  /** Default: the session store. The service worker passes its own (it has no store). */
  sessionState?: () => SessionState;
  /** Default: `withSyncLock` with this database for the lease fallback. */
  lock?: SyncLock;
  now?: () => Date;
}

export interface SyncEngine {
  /**
   * Pushes the whole outbox, then pulls, holding the origin-wide sync lock. Calls made while this engine's
   * run is in flight share that run; when another tab or the service worker holds the lock, the run ends
   * at once as `retry` with errorCode BUSY.
   */
  runOnce(): Promise<SyncOutcome>;
}

// ---------------------------------------------------------------------------------------------
// Timestamps

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):?(\d{2}))$/i;

/**
 * Any ISO-8601 instant with an offset -> UTC "YYYY-MM-DDTHH:mm:ss.sssZ" (extra fraction digits are cut),
 * so that instants compare correctly as text. Text it cannot read is returned unchanged.
 */
export function normaliseInstant(s: string): string {
  const m = INSTANT.exec(s);
  if (!m) return s;
  const [, y, mo, d, h, mi, sec = '0', frac = '', zone = 'Z', sign, oh, om] = m;
  const ms = Number((frac + '000').slice(0, 3));
  let t = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec), ms);
  if (zone.toUpperCase() !== 'Z') {
    const offsetMin = Number(oh) * 60 + Number(om);
    t -= (sign === '-' ? -1 : 1) * offsetMin * 60_000;
  }
  const out = new Date(t);
  return Number.isNaN(out.getTime()) ? s : out.toISOString();
}

// ---------------------------------------------------------------------------------------------
// Push

const payloadOf = (row: OutboxRow) => JSON.parse(row.payloadJson) as Record<string, unknown>;
const itemId = (row: OutboxRow) => payloadOf(row).id as string;

/**
 * One push body for these outbox rows (given in seq order). Each list keeps seq order; `order` is the
 * order the server answers in: officers, then buses, then entries, then vehicles, then passes. The v2
 * lists are left out when empty, so a push of v1 items only is exactly the v1 body. The rows come from
 * one outbox read of at most PUSH_CHUNK items, so the server's 500-item cap counts all five lists.
 */
export function buildPushRequest(rows: OutboxRow[], deviceId: string): { body: PushRequest; order: OutboxRow[] } {
  const officerRows = rows.filter((r) => r.kind === 'officer');
  const busRows = rows.filter((r) => r.kind === 'bus');
  const entryRows = rows.filter((r) => isEntryKind(r.kind));
  const vehicleRows = rows.filter((r) => r.kind === 'vehicle');
  const vehicleTypeRows = rows.filter((r) => r.kind === 'vehicleType');
  const passRows = rows.filter((r) => isPassKind(r.kind));
  const body: PushRequest = {
    deviceId,
    officers: officerRows.map(payloadOf),
    buses: busRows.map(payloadOf),
    entries: entryRows.map(payloadOf),
  };
  // setType ops follow the creates in the same list: the vehicle they change may be created in this push.
  const vehicleItems = [...vehicleRows, ...vehicleTypeRows];
  if (vehicleItems.length > 0) body.vehicles = vehicleItems.map(payloadOf);
  if (passRows.length > 0) body.passes = passRows.map(payloadOf);
  return { body, order: [...officerRows, ...busRows, ...entryRows, ...vehicleItems, ...passRows] };
}

function checkResults(order: OutboxRow[], results: unknown): PushResult[] {
  if (!Array.isArray(results) || results.length !== order.length) {
    throw badResponse('Push answer does not have one result per item');
  }
  results.forEach((r: Partial<PushResult> | null, i) => {
    if (!r || r.id !== itemId(order[i]!) || !STATUSES.has(r.status as string)) {
      throw badResponse(`Push result ${i} does not match its item`);
    }
    if (r.entry) checkServerEntry(r.entry, `Push result ${i}`);
    if (r.pass) checkServerPass(r.pass, `Push result ${i}`);
  });
  return results as PushResult[];
}

function serverEntryFields(e: ServerEntry) {
  return {
    busId: e.busId,
    officerId: e.officerId,
    regNoSnapshot: e.regNoSnapshot,
    busTypeSnapshot: e.busTypeSnapshot,
    officerNameSnapshot: e.officerNameSnapshot,
    tickets: e.tickets,
    amountPaise: e.amountPaise,
    businessDate: e.businessDate,
    deviceCreatedAt: normaliseInstant(e.deviceCreatedAt),
    isVoided: e.isVoided,
    voidReason: e.voidReason ?? null,
  };
}

interface Tables {
  buses: Table<Bus, string>;
  officers: Table<Officer, string>;
  entries: Table<Entry, string>;
  outbox: Table<OutboxRow, string>;
  kv: Table<KvRow, string>;
  vehicles: Table<Vehicle, string>;
  passes: Table<Pass, string>;
  vehicleTypes: Table<VehicleType, string>;
  feeHistory: Table<FeeRow, string>;
}

/** The transaction's tables, looked up on first use (a transaction holds only the tables it names). */
const tablesOf = (tx: Transaction): Tables => ({
  get buses() {
    return tx.table('buses');
  },
  get officers() {
    return tx.table('officers');
  },
  get entries() {
    return tx.table('entries');
  },
  get outbox() {
    return tx.table('outbox');
  },
  get kv() {
    return tx.table('kv');
  },
  get vehicles() {
    return tx.table('vehicles');
  },
  get passes() {
    return tx.table('passes');
  },
  get vehicleTypes() {
    return tx.table('vehicleTypes');
  },
  get feeHistory() {
    return tx.table('feeHistory');
  },
});

/**
 * Inserts or overwrites the local copy of a server entry (every Entry field is written). The shift is
 * the server's when it sends one (pull); a push result's entry has none, so the local one is kept, or
 * worked out from the device time.
 */
async function putServerEntry(t: Tables, e: ServerEntry, syncState: Entry['syncState'], at: string): Promise<void> {
  const fields = serverEntryFields(e);
  const shift = e.shift ?? (await t.entries.get(e.id))?.shift ?? shiftOf(new Date(fields.deviceCreatedAt));
  await t.entries.put({ id: e.id, ...fields, shift, syncState, updatedAt: at });
}

/** Inserts or overwrites the local copy of a server pass (every Pass field is written). */
async function putServerPass(t: Tables, p: ServerPass, syncState: Pass['syncState'], at: string): Promise<void> {
  await t.passes.put({
    id: p.id,
    vehicleId: p.vehicleId ?? null,
    regNoSnapshot: p.vehicleId == null ? null : p.regNoSnapshot,
    vehicleTypeId: p.vehicleTypeId,
    vehicleTypeNameSnapshot: p.vehicleTypeNameSnapshot,
    feePaise: p.feePaise,
    feeDiffers: p.feeDiffers === true,
    officerId: p.officerId,
    officerNameSnapshot: p.officerNameSnapshot,
    businessDate: p.businessDate,
    shift: p.shift,
    deviceCreatedAt: normaliseInstant(p.deviceCreatedAt),
    isVoided: p.isVoided,
    voidReason: p.voidReason ?? null,
    syncState,
    updatedAt: at,
  });
}

/** Entry ids that still have items in the outbox. */
async function entryIdsInOutbox(t: Tables): Promise<Set<string>> {
  const rows = await t.outbox.where('kind').anyOf([...ENTRY_KINDS]).toArray();
  return new Set(rows.map(itemId));
}

/** Pass ids that still have items in the outbox. */
async function passIdsInOutbox(t: Tables): Promise<Set<string>> {
  const rows = await t.outbox.where('kind').anyOf([...PASS_KINDS]).toArray();
  return new Set(rows.map(itemId));
}

/**
 * Applies one push answer, in one transaction. `order` is the rows in the server's answer order (see
 * buildPushRequest); the results must match it one to one, or nothing is applied (ApiError BAD_RESPONSE).
 */
export async function applyPushResults(
  db: BusStandDb,
  order: OutboxRow[],
  rawResults: unknown,
  now: () => Date = () => new Date(),
): Promise<{ pushed: number; merged: number; rejected: number }> {
  const results = checkResults(order, rawResults);
  const at = now().toISOString();

  return runTx(db, remapTables(db), async (tx) => {
    const t = tablesOf(tx);
    let pushed = 0;
    let merged = 0;
    let rejected = 0;
    const settled = new Set<string>();
    const settledPasses = new Set<string>();

    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      const row = order[i]!;
      const id = itemId(row);
      // Whatever the status: a lost `merged` answer comes back as `duplicate` with canonicalId.
      if (r.canonicalId && isMasterKind(row.kind) && r.canonicalId !== id) {
        await remapId(tx, id, r.canonicalId);
        merged++;
      }
      await t.outbox.delete(row.id);

      if (r.status === 'rejected') {
        rejected++;
        // A refused relist is only dropped: the vehicle stays listed and its passes stand; the next
        // pull brings the server's type back (nothing pending protects ours any more).
        if (row.kind === 'vehicleType') continue;
        if (isMasterKind(row.kind)) {
          // Refused for good: keep the row for the entries/passes that name it, but stop offering it.
          // Entries and passes saved on it come back rejected too.
          const master = row.kind === 'bus' ? t.buses : row.kind === 'officer' ? t.officers : t.vehicles;
          await master.update(id, { isActive: false });
          continue;
        }
        if (isPassKind(row.kind)) {
          // As for entries: the server's copy replaces ours unless a newer change still waits.
          if (r.pass && r.pass.id === id && !(await passIdsInOutbox(t)).has(id)) {
            await putServerPass(t, r.pass, 'needsAdmin', at);
          } else {
            await t.passes.update(id, { syncState: 'needsAdmin', updatedAt: at });
          }
          continue;
        }
        // A newer change for this entry still waits in the outbox: local stays on top, as in the pull.
        if (r.entry && r.entry.id === id && !(await entryIdsInOutbox(t)).has(id)) {
          await putServerEntry(t, r.entry, 'needsAdmin', at);
        } else {
          await t.entries.update(id, { syncState: 'needsAdmin', updatedAt: at });
        }
        continue;
      }
      pushed++;
      if (isEntryKind(row.kind)) settled.add(id);
      if (isPassKind(row.kind)) settledPasses.add(id);
    }

    // Synced only once nothing else for the entry waits; a needsAdmin mark stays.
    const waiting = await entryIdsInOutbox(t);
    for (const id of settled) {
      if (waiting.has(id)) continue;
      const e = await t.entries.get(id);
      if (e?.syncState === 'pending') await t.entries.update(id, { syncState: 'synced' });
    }
    const passesWaiting = settledPasses.size > 0 ? await passIdsInOutbox(t) : new Set<string>();
    for (const id of settledPasses) {
      if (passesWaiting.has(id)) continue;
      const p = await t.passes.get(id);
      if (p?.syncState === 'pending') await t.passes.update(id, { syncState: 'synced' });
    }
    return { pushed, merged, rejected };
  });
}

// ---------------------------------------------------------------------------------------------
// Pull

function checkPull(p: unknown): PullResponse {
  const pull = p as Partial<PullResponse> | null;
  if (
    !pull ||
    typeof pull.businessDate !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(pull.businessDate) ||
    !Array.isArray(pull.buses) ||
    !Array.isArray(pull.officers) ||
    !Array.isArray(pull.entries)
  ) {
    throw badResponse('Pull answer is not a snapshot');
  }
  pull.buses.forEach((b, i) => {
    if (!b || typeof b.id !== 'string' || typeof b.regNo !== 'string' || !isBusType(b.busType)) {
      throw badResponse(`Pull bus ${i} has a bad id, regNo or busType`);
    }
  });
  pull.entries.forEach((e, i) => checkServerEntry(e, `Pull entry ${i}`));
  checkPullV2(pull);
  return pull as PullResponse;
}

/** The v2 members, when present (an older server leaves them out). */
function checkPullV2(pull: Partial<PullResponse>): void {
  const list = (name: keyof PullResponse): unknown[] | null => {
    const v = pull[name];
    if (v == null) return null;
    if (!Array.isArray(v)) throw badResponse(`Pull ${name} is not a list`);
    return v;
  };
  list('vehicleTypes')?.forEach((x, i) => {
    const t = x as Partial<VehicleType> | null;
    if (!t || !isText(t.id) || !isText(t.name) || !isInt(t.sortOrder) || typeof t.isActive !== 'boolean') {
      throw badResponse(`Pull vehicle type ${i} has a bad id, name, sortOrder or isActive`);
    }
  });
  list('feeHistory')?.forEach((x, i) => {
    const f = x as Partial<FeeRow> | null;
    if (!f || !isText(f.id) || !isText(f.vehicleTypeId) || !isInt(f.feePaise) || !isDate(f.effectiveFrom) || !isText(f.createdAt)) {
      throw badResponse(`Pull fee row ${i} has a bad id, vehicleTypeId, feePaise, effectiveFrom or createdAt`);
    }
  });
  list('vehicles')?.forEach((x, i) => {
    const v = x as Partial<Vehicle> | null;
    if (!v || !isText(v.id) || !isText(v.regNo) || !isText(v.vehicleTypeId)) {
      throw badResponse(`Pull vehicle ${i} has a bad id, regNo or vehicleTypeId`);
    }
  });
  list('passes')?.forEach((p, i) => checkServerPass(p, `Pull pass ${i}`));
}

/** A key no real regKey or nameKey can take (both never start with a space). */
const parkedKey = (id: string) => ` ${id}`;

/**
 * Applies a pull snapshot and returns the number of server entries in it. Everything but vehicles is
 * applied in one transaction; vehicles follow in their own step (ingestVehicles).
 * - Clock: stores serverTime minus the device's time at receipt (when serverTime can be read).
 * - Buses: all upserted. A server bus whose key a not-yet-pushed local bus holds is left until that bus
 *   is pushed and merged into it.
 * - Officers: the returned ones upserted as active; local ones not returned are made inactive unless a
 *   pending outbox item refers to them.
 * - Entries of the server's today and yesterday: the server copy replaces the local one, except entries
 *   that still have outbox items (local stays on top). Missing ones are added as synced; synced local
 *   ones the server does not list for those days are dropped. A needsAdmin mark is kept. The entry's
 *   shift is the server's.
 * v2 members, each only when the server sends it (an older server leaves the local copy alone):
 * - Vehicle types and fee history: replaced as a whole. Passes keep their own type and fee snapshots.
 * - Vehicles (active ones only): upserted as buses are; local ones not listed are made inactive unless
 *   a pending outbox item refers to them. Only rows that differ are written (see ingestVehicles).
 * - Passes of today and yesterday: as entries.
 * The outbox is read inside the same transaction as the writes, so an item saved while the pull was on
 * the wire wins.
 */
export async function ingestPull(db: BusStandDb, raw: unknown, now: () => Date = () => new Date()): Promise<number> {
  const pull = checkPull(raw);
  const received = now();
  const at = received.toISOString();
  const days = [pull.businessDate, addDays(pull.businessDate, -1)];
  const serverMs = typeof pull.serverTime === 'string' ? Date.parse(normaliseInstant(pull.serverTime)) : NaN;

  // Vehicles are not in this transaction: the list grows with every registration ever seen, so they
  // get their own diff-and-write step below (ingestVehicles) that keeps the outbox free meanwhile.
  const tables = [db.buses, db.officers, db.entries, db.kv, db.outbox, db.passes, db.vehicleTypes, db.feeHistory];
  await runTx(db, tables, async (tx) => {
    const t = tablesOf(tx);
    if (Number.isFinite(serverMs)) {
      await t.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: String(Math.round(serverMs - received.getTime())) });
    }
    const pending = (await t.outbox.toArray()).map((r) => ({ kind: r.kind, p: payloadOf(r) }));
    const pendingBusCreates = new Set(pending.filter((x) => x.kind === 'bus').map((x) => x.p.id as string));
    const pendingOfficerCreates = new Set(pending.filter((x) => x.kind === 'officer').map((x) => x.p.id as string));
    const officersInUse = new Set([
      ...pendingOfficerCreates,
      ...pending
        .filter((x) => (isEntryKind(x.kind) || isPassKind(x.kind)) && x.p.officerId)
        .map((x) => x.p.officerId as string),
    ]);
    const pendingEntries = new Set(pending.filter((x) => isEntryKind(x.kind)).map((x) => x.p.id as string));
    const pendingPasses = new Set(pending.filter((x) => isPassKind(x.kind)).map((x) => x.p.id as string));

    // --- buses
    const busBefore = new Map(
      (await t.buses.bulkGet(pull.buses.map((b) => b.id))).filter((b): b is Bus => !!b).map((b) => [b.id, b]),
    );
    // Park the keys of rows about to be rewritten, so that two buses can swap registrations.
    for (const id of busBefore.keys()) await t.buses.update(id, { regKey: parkedKey(id) });
    for (const b of pull.buses) {
      const key = regKey(b.regNo);
      const holder = await t.buses.where('regKey').equals(key).filter((x) => x.id !== b.id).first();
      const before = busBefore.get(b.id);
      if (holder && pendingBusCreates.has(holder.id)) {
        // The push will merge the local bus into this one; keep the local key holder until then.
        if (before) {
          await t.buses.update(b.id, { regKey: before.regKey, busType: b.busType, isActive: b.isActive, updatedAt: at });
        }
        continue;
      }
      if (holder) {
        // A local row the server does not know under this key.
        await t.buses.update(holder.id, { regKey: parkedKey(holder.id), isActive: false });
      }
      const fields = { regNo: b.regNo, regKey: key, busType: b.busType, isActive: b.isActive, updatedAt: at };
      const current = await t.buses.get(b.id);
      await t.buses.put(current ? { ...current, ...fields } : { id: b.id, ...fields, createdAt: at });
    }

    // --- officers
    const serverOfficerIds = new Set(pull.officers.map((o) => o.id));
    const officerBefore = new Map(
      (await t.officers.bulkGet([...serverOfficerIds])).filter((o): o is Officer => !!o).map((o) => [o.id, o]),
    );
    for (const id of officerBefore.keys()) await t.officers.update(id, { nameKey: parkedKey(id) });
    for (const o of pull.officers) {
      const key = nameKey(o.name);
      const holder = await t.officers.where('nameKey').equals(key).filter((x) => x.id !== o.id).first();
      const before = officerBefore.get(o.id);
      if (holder && pendingOfficerCreates.has(holder.id)) {
        if (before) await t.officers.update(o.id, { nameKey: before.nameKey, isActive: true });
        continue;
      }
      if (holder) {
        await t.officers.update(holder.id, { nameKey: parkedKey(holder.id), isActive: false });
      }
      const fields = { name: o.name, nameKey: key, isActive: true };
      const current = await t.officers.get(o.id);
      await t.officers.put(current ? { ...current, ...fields } : { id: o.id, ...fields, createdAt: at });
    }
    await t.officers
      .filter((o) => o.isActive && !serverOfficerIds.has(o.id) && !officersInUse.has(o.id))
      .modify({ isActive: false });

    // --- entries
    const serverEntryIds = new Set(pull.entries.map((e) => e.id));
    for (const e of pull.entries) {
      if (pendingEntries.has(e.id)) continue;
      const local = await t.entries.get(e.id);
      await putServerEntry(t, e, local?.syncState === 'needsAdmin' ? 'needsAdmin' : 'synced', at);
    }
    const stale = (await t.entries.where('businessDate').anyOf(days).toArray())
      .filter((e) => e.syncState === 'synced' && !serverEntryIds.has(e.id) && !pendingEntries.has(e.id))
      .map((e) => e.id);
    await t.entries.bulkDelete(stale);

    // --- v2: fee list
    if (pull.vehicleTypes) {
      await t.vehicleTypes.clear();
      await t.vehicleTypes.bulkPut(
        pull.vehicleTypes.map((x) => ({ id: x.id, name: x.name, sortOrder: x.sortOrder, isActive: x.isActive })),
      );
    }
    if (pull.feeHistory) {
      await t.feeHistory.clear();
      await t.feeHistory.bulkPut(
        pull.feeHistory.map((f) => ({
          id: f.id,
          vehicleTypeId: f.vehicleTypeId,
          feePaise: f.feePaise,
          effectiveFrom: f.effectiveFrom,
          changedByRole: f.changedByRole,
          officerName: f.officerName ?? null,
          reason: f.reason ?? null,
          createdAt: normaliseInstant(f.createdAt),
        })),
      );
    }

    // --- v2: passes (as entries)
    if (pull.passes) {
      const serverPassIds = new Set(pull.passes.map((p) => p.id));
      for (const p of pull.passes) {
        if (pendingPasses.has(p.id)) continue;
        const local = await t.passes.get(p.id);
        await putServerPass(t, p, local?.syncState === 'needsAdmin' ? 'needsAdmin' : 'synced', at);
      }
      const stalePasses = (await t.passes.where('businessDate').anyOf(days).toArray())
        .filter((p) => p.syncState === 'synced' && !serverPassIds.has(p.id) && !pendingPasses.has(p.id))
        .map((p) => p.id);
      await t.passes.bulkDelete(stalePasses);
    }
  });
  if (pull.vehicles) await ingestVehicles(db, pull.vehicles, at);
  return pull.entries.length;
}

/**
 * Applies the pull's vehicle list (active vehicles only) as buses are applied: upserted, and local
 * ones not listed made inactive unless a pending outbox item refers to them.
 *
 * The list holds every registration ever seen, so it is not rewritten on every pull: the local table
 * is read once, outside any write transaction, and compared in memory. Only server vehicles that are
 * new or differ, and local active ones the server no longer lists, are written, in a short
 * transaction that re-reads those rows and the outbox, so a vehicle saved while this ran is still
 * protected. A pull that changes nothing opens no write transaction at all.
 */
async function ingestVehicles(db: BusStandDb, server: PullVehicle[], at: string): Promise<void> {
  const local = await db.vehicles.toArray();
  const byId = new Map(local.map((v) => [v.id, v]));
  const serverIds = new Set(server.map((v) => v.id));
  const changed = server.filter((v) => {
    const l = byId.get(v.id);
    return (
      !l || l.regNo !== v.regNo || l.regKey !== regKey(v.regNo) || l.vehicleTypeId !== v.vehicleTypeId || l.isActive !== v.isActive
    );
  });
  const unlisted = local.filter((v) => v.isActive && !serverIds.has(v.id)).map((v) => v.id);
  if (changed.length === 0 && unlisted.length === 0) return;

  await runTx(db, [db.vehicles, db.outbox], async (tx) => {
    const t = tablesOf(tx);
    const pending = (await t.outbox.where('kind').anyOf(['vehicle', 'vehicleType', ...PASS_KINDS]).toArray()).map((r) => ({
      kind: r.kind,
      p: payloadOf(r),
    }));
    const pendingVehicleCreates = new Set(pending.filter((x) => x.kind === 'vehicle').map((x) => x.p.id as string));
    // A relist not yet sent: the local type stays on top until the server has it.
    const pendingTypes = new Set(pending.filter((x) => x.kind === 'vehicleType').map((x) => x.p.id as string));
    const vehiclesInUse = new Set([
      ...pendingVehicleCreates,
      ...pendingTypes,
      ...pending.filter((x) => isPassKind(x.kind) && x.p.vehicleId).map((x) => x.p.vehicleId as string),
    ]);

    const vehicleBefore = new Map(
      (await t.vehicles.bulkGet(changed.map((v) => v.id))).filter((v): v is Vehicle => !!v).map((v) => [v.id, v]),
    );
    // Park the keys of rows about to be rewritten, so that two vehicles can swap registrations.
    for (const id of vehicleBefore.keys()) await t.vehicles.update(id, { regKey: parkedKey(id) });
    for (const v of changed) {
      const key = regKey(v.regNo);
      const holder = await t.vehicles.where('regKey').equals(key).filter((x) => x.id !== v.id).first();
      const before = vehicleBefore.get(v.id);
      if (holder && pendingVehicleCreates.has(holder.id)) {
        // The push will merge the local vehicle into this one; keep the local key holder until then.
        if (before) {
          await t.vehicles.update(v.id, {
            regKey: before.regKey,
            vehicleTypeId: pendingTypes.has(v.id) ? before.vehicleTypeId : v.vehicleTypeId,
            isActive: v.isActive,
            updatedAt: at,
          });
        }
        continue;
      }
      if (holder) await t.vehicles.update(holder.id, { regKey: parkedKey(holder.id), isActive: false });
      const typeId = pendingTypes.has(v.id) && before ? before.vehicleTypeId : v.vehicleTypeId;
      const fields = { regNo: v.regNo, regKey: key, vehicleTypeId: typeId, isActive: v.isActive, updatedAt: at };
      await t.vehicles.put(before ? { ...before, ...fields } : { id: v.id, ...fields, createdAt: at });
    }

    for (const v of await t.vehicles.bulkGet(unlisted)) {
      if (v && v.isActive && !serverIds.has(v.id) && !vehiclesInUse.has(v.id)) {
        await t.vehicles.update(v.id, { isActive: false });
      }
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Run

interface Stop {
  kind: Exclude<SyncOutcomeKind, 'done' | 'offline'>;
  errorCode: string;
}

/** How a failed request ends the run. */
function classify(e: unknown): Stop {
  if (e instanceof NetworkError) return { kind: 'retry', errorCode: e.timedOut ? 'TIMEOUT' : 'NETWORK' };
  if (e instanceof ApiError) {
    if (e.status === 401) return { kind: 'stopped', errorCode: 'EXPIRED' };
    if (e.status === 403) return { kind: 'blocked', errorCode: e.code };
    if (e.status === 408 || e.status === 429 || e.status >= 500 || e.code === 'BAD_RESPONSE') {
      return { kind: 'retry', errorCode: e.code };
    }
    if (e.status >= 400) return { kind: 'blocked', errorCode: e.code }; // the request itself is wrong
    return { kind: 'retry', errorCode: e.code };
  }
  return { kind: 'retry', errorCode: 'LOCAL' };
}

/** Browsers only know for sure when they are offline; `true` just means "maybe". */
async function navigatorOnline(): Promise<boolean> {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

const zero = { pushed: 0, merged: 0, rejected: 0, pulled: 0 };

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const { db, api } = deps;
  const now = deps.now ?? (() => new Date());
  const isOnline = deps.isOnline ?? navigatorOnline;
  const sessionState = deps.sessionState ?? (() => useSessionStore.getState().state);
  const lock: SyncLock = deps.lock ?? ((fn) => withSyncLock(fn, { db }));
  let inflight: Promise<SyncOutcome> | null = null;

  async function run(): Promise<SyncOutcome> {
    try {
      const session = sessionState();
      // An admin may not push (the server answers 403); do not even try.
      if (session === 'admin') return { kind: 'blocked', errorCode: 'FORBIDDEN', ...zero };
      if (session !== 'officer') {
        return { kind: 'stopped', errorCode: session === 'expired' ? 'EXPIRED' : 'SIGNED_OUT', ...zero };
      }
      if (!(await isOnline().catch(() => true))) return { kind: 'offline', ...zero };
      const outcome = await lock(attempt);
      return outcome === 'busy' ? { kind: 'retry', errorCode: 'BUSY', ...zero } : outcome;
    } catch {
      // a local failure outside a request (database); the outbox is as it was
      return { kind: 'retry', errorCode: 'LOCAL', ...zero };
    }
  }

  async function attempt(): Promise<SyncOutcome> {
    const counts = { ...zero };
    const end = (kind: SyncOutcomeKind, errorCode?: string): SyncOutcome =>
      errorCode ? { kind, errorCode, ...counts } : { kind, ...counts };
    const device = await deps.deviceId();

    // Push until the outbox is empty, items saved meanwhile included. Rows are read, then the request is
    // sent outside any transaction, then the answer is applied in one transaction.
    for (;;) {
      const rows = await pendingRows(db, PUSH_CHUNK);
      if (rows.length === 0) break;
      const { body, order } = buildPushRequest(rows, device);
      try {
        const answer = await api.post<PushResponse | undefined>('/api/sync/push', body);
        const c = await applyPushResults(db, order, answer?.results, now);
        counts.pushed += c.pushed;
        counts.merged += c.merged;
        counts.rejected += c.rejected;
      } catch (e) {
        const stop = classify(e);
        await noteFailure(
          db,
          rows.map((r) => r.id),
          stop.errorCode,
        ).catch(() => {
          // bookkeeping only
        });
        return end(stop.kind, stop.errorCode);
      }
    }

    try {
      // v=2 opts in to the vehicle pass members (contract section 7.2); without it the server sends v1 only.
      const snapshot = await api.get<PullResponse>('/api/sync/pull?v=2');
      counts.pulled = await ingestPull(db, snapshot, now);
    } catch (e) {
      const stop = classify(e);
      return end(stop.kind, stop.errorCode);
    }
    return end('done');
  }

  return {
    runOnce() {
      inflight ??= run().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
}
