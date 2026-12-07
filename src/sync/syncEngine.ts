import type { Table, Transaction } from 'dexie';
import { ApiError, NetworkError, type ApiClient } from '@/api/apiClient';
import { addDays } from '@/core/businessDate';
import { nameKey, regKey } from '@/core/keys';
import type { BusStandDb } from '@/db/client';
import { SERVER_CLOCK_OFFSET_KEY } from '@/db/kvKeys';
import { runTx } from '@/db/runTx';
import type { Bus, Entry, KvRow, Officer, OutboxKind, OutboxRow } from '@/db/schema';
import { useSessionStore, type SessionState } from '@/state/session';
import { withSyncLock, type SyncLock } from './lock';
import { noteFailure, pendingRows, remapId, remapTables } from './outbox';
import type {
  PullResponse,
  PushRequest,
  PushResponse,
  PushResult,
  ServerEntry,
  SyncOutcome,
  SyncOutcomeKind,
} from './types';

/** Outbox items per push request (the server takes at most 500). */
export const PUSH_CHUNK = 200;

const ENTRY_KINDS: readonly OutboxKind[] = ['entryCreate', 'entryUpdate', 'entryVoid'];
const STATUSES = new Set(['accepted', 'duplicate', 'merged', 'rejected']);
const isEntryKind = (k: OutboxKind) => ENTRY_KINDS.includes(k);

/** The server answered 2xx with something that does not fit the contract: retried later, nothing applied. */
const badResponse = (detail: string) => new ApiError(200, 'BAD_RESPONSE', detail);

const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isBusType = (v: unknown) => v === 1 || v === 2;

/** Money and counts must be integers (paise), and bus types 1 or 2, before anything is stored. */
function checkServerEntry(e: unknown, where: string): void {
  const x = e as Partial<ServerEntry> | null;
  if (!x || typeof x.id !== 'string' || !isInt(x.tickets) || !isInt(x.amountPaise) || !isBusType(x.busTypeSnapshot)) {
    throw badResponse(`${where}: entry has a bad id, tickets, amountPaise or busTypeSnapshot`);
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
 * order the server answers in: officers, then buses, then entries.
 */
export function buildPushRequest(rows: OutboxRow[], deviceId: string): { body: PushRequest; order: OutboxRow[] } {
  const officerRows = rows.filter((r) => r.kind === 'officer');
  const busRows = rows.filter((r) => r.kind === 'bus');
  const entryRows = rows.filter((r) => isEntryKind(r.kind));
  return {
    body: {
      deviceId,
      officers: officerRows.map(payloadOf),
      buses: busRows.map(payloadOf),
      entries: entryRows.map(payloadOf),
    },
    order: [...officerRows, ...busRows, ...entryRows],
  };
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
}

const tablesOf = (tx: Transaction): Tables => ({
  buses: tx.table('buses'),
  officers: tx.table('officers'),
  entries: tx.table('entries'),
  outbox: tx.table('outbox'),
  kv: tx.table('kv'),
});

/** Inserts or overwrites the local copy of a server entry (every Entry field is written). */
async function putServerEntry(t: Tables, e: ServerEntry, syncState: Entry['syncState'], at: string): Promise<void> {
  await t.entries.put({ id: e.id, ...serverEntryFields(e), syncState, updatedAt: at });
}

/** Entry ids that still have items in the outbox. */
async function entryIdsInOutbox(t: Tables): Promise<Set<string>> {
  const rows = await t.outbox.where('kind').anyOf([...ENTRY_KINDS]).toArray();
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

    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      const row = order[i]!;
      const id = itemId(row);
      // Whatever the status: a lost `merged` answer comes back as `duplicate` with canonicalId.
      if (r.canonicalId && (row.kind === 'bus' || row.kind === 'officer') && r.canonicalId !== id) {
        await remapId(tx, id, r.canonicalId);
        merged++;
      }
      await t.outbox.delete(row.id);

      if (r.status === 'rejected') {
        rejected++;
        if (row.kind === 'bus' || row.kind === 'officer') {
          // Refused for good: keep the row for the entries that name it, but stop offering it.
          // Entries saved on it come back rejected too.
          await (row.kind === 'bus' ? t.buses : t.officers).update(id, { isActive: false });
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
    }

    // Synced only once nothing else for the entry waits; a needsAdmin mark stays.
    const waiting = await entryIdsInOutbox(t);
    for (const id of settled) {
      if (waiting.has(id)) continue;
      const e = await t.entries.get(id);
      if (e?.syncState === 'pending') await t.entries.update(id, { syncState: 'synced' });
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
  return pull as PullResponse;
}

/** A key no real regKey or nameKey can take (both never start with a space). */
const parkedKey = (id: string) => ` ${id}`;

/**
 * Applies a pull snapshot in one transaction and returns the number of server entries in it.
 * - Clock: stores serverTime minus the device's time at receipt (when serverTime can be read).
 * - Buses: all upserted. A server bus whose key a not-yet-pushed local bus holds is left until that bus
 *   is pushed and merged into it.
 * - Officers: the returned ones upserted as active; local ones not returned are made inactive unless a
 *   pending outbox item refers to them.
 * - Entries of the server's today and yesterday: the server copy replaces the local one, except entries
 *   that still have outbox items (local stays on top). Missing ones are added as synced; synced local
 *   ones the server does not list for those days are dropped. A needsAdmin mark is kept.
 * The outbox is read inside the same transaction, so an item saved while the pull was on the wire wins.
 */
export async function ingestPull(db: BusStandDb, raw: unknown, now: () => Date = () => new Date()): Promise<number> {
  const pull = checkPull(raw);
  const received = now();
  const at = received.toISOString();
  const days = [pull.businessDate, addDays(pull.businessDate, -1)];
  const serverMs = typeof pull.serverTime === 'string' ? Date.parse(normaliseInstant(pull.serverTime)) : NaN;

  await runTx(db, [db.buses, db.officers, db.entries, db.kv, db.outbox], async (tx) => {
    const t = tablesOf(tx);
    if (Number.isFinite(serverMs)) {
      await t.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: String(Math.round(serverMs - received.getTime())) });
    }
    const pending = (await t.outbox.toArray()).map((r) => ({ kind: r.kind, p: payloadOf(r) }));
    const pendingBusCreates = new Set(pending.filter((x) => x.kind === 'bus').map((x) => x.p.id as string));
    const pendingOfficerCreates = new Set(pending.filter((x) => x.kind === 'officer').map((x) => x.p.id as string));
    const officersInUse = new Set([
      ...pendingOfficerCreates,
      ...pending.filter((x) => isEntryKind(x.kind) && x.p.officerId).map((x) => x.p.officerId as string),
    ]);
    const pendingEntries = new Set(pending.filter((x) => isEntryKind(x.kind)).map((x) => x.p.id as string));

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
  });
  return pull.entries.length;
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
      const snapshot = await api.get<PullResponse>('/api/sync/pull');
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
