import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

export const API = 'http://api.test';
export const OFFICER_TOKEN = 'access-officer';
export const ADMIN_TOKEN = 'access-admin';

/** IST calendar date of an instant (UTC+05:30, no daylight saving). */
export const istDate = (d: Date = new Date()): string => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

interface Entry {
  id: string;
  busId: string;
  officerId: string;
  regNoSnapshot: string;
  busTypeSnapshot: number;
  officerNameSnapshot: string;
  tickets: number;
  amountPaise: number;
  businessDate: string;
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  clockSuspect: boolean;
  serverReceivedAt: string;
  updatedAt: string;
}
interface Bus {
  id: string;
  regNo: string;
  busType: number;
  isActive: boolean;
}
interface Officer {
  id: string;
  name: string;
  isActive: boolean;
}
interface Audit {
  id: number;
  entity: string;
  entityId: string;
  action: string;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  reason: string | null;
  actorRole: string;
  officerName: string | null;
  deviceId: string | null;
  at: string;
}
type PushEntryItem = { op: string; id: string; [k: string]: unknown };
interface PushBody {
  deviceId: string;
  officers: { id: string; name: string }[];
  buses: { id: string; regNo: string; busType: number }[];
  entries: PushEntryItem[];
  vehicles?: { op?: string; id: string; regNo: string; vehicleTypeId: string; officerId?: string; createdAt?: string }[] | null;
  passes?: PushEntryItem[] | null;
}

type Shift = 'morning' | 'evening';
/** Morning before 13:00 IST, evening from 13:00 (sync contract 7.1). */
export const shiftOf = (d: Date): Shift => ((d.getTime() + 330 * 60_000) % 86_400_000 < 13 * 3_600_000 ? 'morning' : 'evening');

interface VehicleType {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}
interface FeeRow {
  id: string;
  vehicleTypeId: string;
  feePaise: number;
  effectiveFrom: string;
  changedByRole: string;
  officerName: string | null;
  reason: string | null;
  createdAt: string;
}
interface Vehicle {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  isActive: boolean;
}
interface Pass {
  id: string;
  vehicleId: string | null;
  regNoSnapshot: string | null;
  vehicleTypeId: string;
  vehicleTypeNameSnapshot: string;
  feePaise: number;
  feeDiffers: boolean;
  officerId: string;
  officerNameSnapshot: string;
  businessDate: string;
  shift: Shift;
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  updatedAt: string;
}
interface Deposit {
  id: string;
  date: string;
  shift: Shift;
  amountPaise: number;
  expectedAtRecordingPaise: number;
  note: string | null;
  recordedAt: string;
  updatedAt: string;
}

export const TYPE_IDS = {
  intrastate: 'aaaaaaaa-0000-4000-8000-000000000001',
  interstate: 'aaaaaaaa-0000-4000-8000-000000000002',
  car: 'aaaaaaaa-0000-4000-8000-000000000003',
  goods: 'aaaaaaaa-0000-4000-8000-000000000004',
  tempo: 'aaaaaaaa-0000-4000-8000-000000000005',
} as const;

/** Lower-case letters and digits only: the registration key of the backend contract. */
const regKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');


const addDaysIso = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
/** The start of the day, Monday-first week or month a date falls in (the backend's bucket starts). */
function bucketStart(date: string, bucket: 'day' | 'week' | 'month'): string {
  if (bucket === 'day') return date;
  if (bucket === 'month') return `${date.slice(0, 8)}01`;
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return addDaysIso(date, -dow);
}
/** IST wall clock of an instant: "HH:MM" and the hour. */
const istClock = (d: Date): string => new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16);

/**
 * In-memory stand-in for the backend, following backend/docs/sync-contract.md (login/refresh/logout, push
 * results by id, pull with serverTime) and the admin endpoints of AdminController (day entries, edit, void,
 * audit). One instance per test; state is plain data the specs can read.
 */
export function createMockApi(opts: { now?: () => Date } = {}) {
  /** The server's clock: real time unless a spec fixes it (it must agree with the page's clock). */
  const now = opts.now ?? (() => new Date());
  const businessDate = istDate(now());
  const state = {
    businessDate,
    buses: new Map<string, Bus>([
      ['11111111-1111-4111-8111-111111111111', { id: '11111111-1111-4111-8111-111111111111', regNo: 'JH01AB1234', busType: 2, isActive: true }],
      ['22222222-2222-4222-8222-222222222222', { id: '22222222-2222-4222-8222-222222222222', regNo: 'JH02CD5678', busType: 1, isActive: true }],
    ]),
    officers: new Map<string, Officer>([
      ['33333333-3333-4333-8333-333333333333', { id: '33333333-3333-4333-8333-333333333333', name: 'Rakesh Kumar', isActive: true }],
    ]),
    entries: new Map<string, Entry>(),
    audit: [] as Audit[],
    appliedOps: new Set<string>(),
    vehicleTypes: new Map<string, VehicleType>(
      (
        [
          [TYPE_IDS.intrastate, 'Bus (intrastate)', 1, 15000],
          [TYPE_IDS.interstate, 'Bus (interstate)', 2, 15000],
          [TYPE_IDS.car, 'Car', 3, 5000],
          [TYPE_IDS.goods, 'Goods vehicle', 4, 5000],
          [TYPE_IDS.tempo, 'Tempo', 5, 2000],
        ] as const
      ).map(([id, name, sortOrder]) => [id, { id, name, sortOrder, isActive: true }]),
    ),
    feeHistory: [
      [TYPE_IDS.intrastate, 15000],
      [TYPE_IDS.interstate, 15000],
      [TYPE_IDS.car, 5000],
      [TYPE_IDS.goods, 5000],
      [TYPE_IDS.tempo, 2000],
    ].map(
      ([vehicleTypeId, feePaise], i): FeeRow => ({
        id: `bbbbbbbb-0000-4000-8000-00000000000${i + 1}`,
        vehicleTypeId: vehicleTypeId as string,
        feePaise: feePaise as number,
        effectiveFrom: '2000-01-01',
        changedByRole: 'System',
        officerName: null,
        reason: 'Initial fee',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ),
    vehicles: new Map<string, Vehicle>(),
    /** Ids of merged vehicles -> the canonical vehicle. */
    vehicleAliases: new Map<string, string>(),
    /** Applied vehicle setType ops that changed a type (no-ops are not recorded), like the server's audit rows. */
    setTypeOps: [] as { id: string; vehicleTypeId: string; officerId?: string }[],
    passes: new Map<string, Pass>(),
    deposits: [] as Deposit[],
    /** When true, the next push is applied but its answer is lost (the connection drops): the phone retries. */
    loseNextPushAnswer: false,
    /** Every push body received, in order. */
    pushes: [] as PushBody[],
    pulls: 0,
    /** Query strings of every dashboard and CSV export request, in order. */
    dashboardRequests: [] as string[],
    exportRequests: [] as string[],
    logins: [] as string[],
    adminPassword: 'pw-test',
  };
  let auditId = 1;

  /** Entry ids in push create items, counted over all pushes: each id must be seen once. */
  const pushedCreateIds = (): string[] =>
    state.pushes.flatMap((p) => p.entries.filter((e) => e.op === 'create').map((e) => e.id));

  /** Pass ids in push create items, counted over all pushes (a retried push repeats its ids). */
  const pushedPassCreateIds = (): string[] =>
    state.pushes.flatMap((p) => (p.passes ?? []).filter((x) => x.op === 'create').map((x) => x.id));

  /** The fee list's fee for a type on a date: the latest row from on or before it (ties: latest change). */
  function feeOn(typeId: string, date: string): number | null {
    const rows = state.feeHistory
      .filter((r) => r.vehicleTypeId === typeId && r.effectiveFrom <= date)
      .sort((a, b) => (a.effectiveFrom === b.effectiveFrom ? a.createdAt.localeCompare(b.createdAt) : a.effectiveFrom.localeCompare(b.effectiveFrom)));
    return rows.length ? rows[rows.length - 1]!.feePaise : null;
  }

  /** Vehicle setType items in push bodies, over all pushes (a retried push repeats them). */
  const pushedSetTypes = () => state.pushes.flatMap((p) => (p.vehicles ?? []).filter((v) => v.op === 'setType'));

  const canonicalVehicle = (id: string): Vehicle | undefined => state.vehicles.get(state.vehicleAliases.get(id) ?? id);

  /** Puts a vehicle on the server directly. */
  function seedVehicle(over: Partial<Vehicle> = {}): Vehicle {
    const v: Vehicle = { id: randomUUID(), regNo: 'JH05ZZ0001', vehicleTypeId: TYPE_IDS.goods, isActive: true, ...over };
    state.vehicles.set(v.id, v);
    return v;
  }

  /**
   * Puts a pass on the server directly (what a push from another device would have left). Defaults: a Car
   * pass at its fee, made now by the officer on duty; `at` is the device time (shift and date follow it).
   */
  function seedPass(over: Partial<Pass> & { at?: Date } = {}): Pass {
    const { at = now(), ...rest } = over;
    const vehicle = rest.vehicleId ? state.vehicles.get(rest.vehicleId)! : seedVehicle({ regNo: `JH09${String(state.vehicles.size).padStart(2, '0')}AA77`, vehicleTypeId: rest.vehicleTypeId ?? TYPE_IDS.car });
    const typeId = rest.vehicleTypeId ?? vehicle.vehicleTypeId;
    const officer = [...state.officers.values()][0]!;
    const date = istDate(at);
    const feePaise = rest.feePaise ?? feeOn(typeId, date) ?? 0;
    const p: Pass = {
      id: randomUUID(),
      vehicleId: vehicle.id,
      regNoSnapshot: vehicle.regNo,
      vehicleTypeId: typeId,
      vehicleTypeNameSnapshot: state.vehicleTypes.get(typeId)!.name,
      feePaise,
      feeDiffers: feePaise !== feeOn(typeId, date),
      officerId: officer.id,
      officerNameSnapshot: officer.name,
      businessDate: date,
      shift: shiftOf(at),
      deviceCreatedAt: at.toISOString(),
      isVoided: false,
      voidReason: null,
      updatedAt: now().toISOString(),
      ...rest,
    };
    state.passes.set(p.id, p);
    return p;
  }

  function audit(e: Entry, action: string, actorRole: string, oldValues: Record<string, unknown>, newValues: Record<string, unknown>, reason: string | null) {
    state.audit.push({
      id: auditId++,
      entity: 'Entry',
      entityId: e.id,
      action,
      oldValues,
      newValues,
      reason,
      actorRole,
      officerName: actorRole === 'Officer' ? e.officerNameSnapshot : null,
      deviceId: null,
      at: now().toISOString(),
    });
  }

  /** Puts an entry on the server directly (what an earlier counter push would have left). */
  function seedEntry(over: Partial<Entry> = {}): Entry {
    const stamp = now().toISOString();
    const bus = [...state.buses.values()][0]!;
    const officer = [...state.officers.values()][0]!;
    const e: Entry = {
      id: '44444444-4444-4444-8444-444444444444',
      busId: bus.id,
      officerId: officer.id,
      regNoSnapshot: bus.regNo,
      busTypeSnapshot: bus.busType,
      officerNameSnapshot: officer.name,
      tickets: 45,
      amountPaise: 1350000,
      businessDate,
      deviceCreatedAt: stamp,
      isVoided: false,
      voidReason: null,
      clockSuspect: false,
      serverReceivedAt: stamp,
      updatedAt: stamp,
      ...over,
    };
    state.entries.set(e.id, e);
    audit(e, 'Create', 'Officer', {}, { regNoSnapshot: e.regNoSnapshot, tickets: e.tickets, amountPaise: e.amountPaise }, null);
    return e;
  }

  function processPush(body: PushBody) {
    const results: Record<string, unknown>[] = [];
    for (const o of body.officers) {
      const same = [...state.officers.values()].find((x) => nameKey(x.name) === nameKey(o.name));
      if (state.officers.has(o.id)) results.push({ id: o.id, status: 'duplicate' });
      else if (same) results.push({ id: o.id, status: 'merged', canonicalId: same.id });
      else {
        state.officers.set(o.id, { id: o.id, name: o.name.trim(), isActive: true });
        results.push({ id: o.id, status: 'accepted' });
      }
    }
    for (const b of body.buses) {
      const same = [...state.buses.values()].find((x) => regKey(x.regNo) === regKey(b.regNo));
      if (state.buses.has(b.id)) results.push({ id: b.id, status: 'duplicate' });
      else if (same) results.push({ id: b.id, status: 'merged', canonicalId: same.id });
      else {
        state.buses.set(b.id, { id: b.id, regNo: b.regNo.trim(), busType: b.busType, isActive: true });
        results.push({ id: b.id, status: 'accepted' });
      }
    }
    for (const item of body.entries) {
      const id = item.id;
      if (item.op === 'create') {
        if (state.entries.has(id)) {
          results.push({ id, status: 'duplicate' });
          continue;
        }
        const bus = state.buses.get(String(item.busId));
        const officer = state.officers.get(String(item.officerId));
        if (!bus || !officer) {
          results.push({ id, status: 'rejected', code: 'VALIDATION' });
          continue;
        }
        const at = String(item.deviceCreatedAt);
        const stamp = now().toISOString();
        const e: Entry = {
          id,
          busId: bus.id,
          officerId: officer.id,
          regNoSnapshot: bus.regNo,
          busTypeSnapshot: bus.busType,
          officerNameSnapshot: officer.name,
          tickets: Number(item.tickets),
          amountPaise: Number(item.amountPaise),
          businessDate: istDate(new Date(at)),
          deviceCreatedAt: at,
          isVoided: false,
          voidReason: null,
          clockSuspect: false,
          serverReceivedAt: stamp,
          updatedAt: stamp,
        };
        state.entries.set(id, e);
        audit(e, 'Create', 'Officer', {}, { regNoSnapshot: e.regNoSnapshot, tickets: e.tickets, amountPaise: e.amountPaise }, null);
        results.push({ id, status: 'accepted' });
        continue;
      }
      // update / void: not needed by the specs beyond replay protection and NOT_FOUND
      const opId = String(item.opId ?? '');
      if (state.appliedOps.has(opId)) {
        results.push({ id, status: 'duplicate' });
        continue;
      }
      const cur = state.entries.get(id);
      if (!cur) {
        results.push({ id, status: 'rejected', code: 'NOT_FOUND' });
        continue;
      }
      if (item.op === 'void') {
        cur.isVoided = true;
        cur.voidReason = String(item.voidReason ?? '');
      } else {
        if (typeof item.tickets === 'number') cur.tickets = item.tickets;
        if (typeof item.amountPaise === 'number') cur.amountPaise = item.amountPaise;
      }
      cur.updatedAt = now().toISOString();
      state.appliedOps.add(opId);
      results.push({ id, status: 'accepted' });
    }
    for (const v of body.vehicles ?? []) {
      if (v.op === 'setType') {
        // Contract §7: idempotent, no op id; the id may be a merged alias; any known type, active or not.
        const target = canonicalVehicle(String(v.id ?? ''));
        if (!target || !state.vehicleTypes.has(String(v.vehicleTypeId ?? ''))) results.push({ id: v.id, status: 'rejected', code: 'VALIDATION' });
        else {
          if (target.vehicleTypeId !== v.vehicleTypeId) {
            target.vehicleTypeId = v.vehicleTypeId;
            state.setTypeOps.push({ id: target.id, vehicleTypeId: v.vehicleTypeId, officerId: v.officerId });
          }
          results.push({ id: v.id, status: 'accepted' });
        }
        continue;
      }
      if (v.op !== undefined && v.op !== 'create') {
        results.push({ id: v.id, status: 'rejected', code: 'VALIDATION' });
        continue;
      }
      const key = regKey(String(v.regNo ?? ''));
      const same = [...state.vehicles.values()].find((x) => regKey(x.regNo) === key);
      if (state.vehicles.has(v.id) || state.vehicleAliases.has(v.id)) results.push({ id: v.id, status: 'duplicate' });
      else if (!key || !state.vehicleTypes.has(v.vehicleTypeId)) results.push({ id: v.id, status: 'rejected', code: 'VALIDATION' });
      else if (same) {
        state.vehicleAliases.set(v.id, same.id);
        results.push({ id: v.id, status: 'merged', canonicalId: same.id });
      } else {
        state.vehicles.set(v.id, { id: v.id, regNo: v.regNo.trim(), vehicleTypeId: v.vehicleTypeId, isActive: true });
        results.push({ id: v.id, status: 'accepted' });
      }
    }
    for (const item of body.passes ?? []) {
      const id = item.id;
      if (item.op === 'create') {
        if (state.passes.has(id)) {
          results.push({ id, status: 'duplicate' });
          continue;
        }
        // No vehicleId: a pass saved without a registration.
        const vehicle = item.vehicleId == null ? null : canonicalVehicle(String(item.vehicleId));
        const officer = state.officers.get(String(item.officerId));
        const type = state.vehicleTypes.get(String(item.vehicleTypeId));
        const fee = item.feePaise;
        if (vehicle === undefined || !officer || !type || !Number.isInteger(fee) || (fee as number) < 1) {
          results.push({ id, status: 'rejected', code: 'VALIDATION' });
          continue;
        }
        const at = new Date(String(item.deviceCreatedAt));
        const date = istDate(at);
        state.passes.set(id, {
          id,
          vehicleId: vehicle?.id ?? null,
          regNoSnapshot: vehicle?.regNo ?? null,
          vehicleTypeId: type.id,
          vehicleTypeNameSnapshot: type.name,
          feePaise: fee as number,
          feeDiffers: fee !== feeOn(type.id, date),
          officerId: officer.id,
          officerNameSnapshot: officer.name,
          businessDate: date,
          shift: shiftOf(at),
          deviceCreatedAt: at.toISOString(),
          isVoided: false,
          voidReason: null,
          updatedAt: now().toISOString(),
        });
        results.push({ id, status: 'accepted' });
        continue;
      }
      const opId = String(item.opId ?? '');
      if (!opId) {
        results.push({ id, status: 'rejected', code: 'VALIDATION' });
        continue;
      }
      if (state.appliedOps.has(opId)) {
        results.push({ id, status: 'duplicate' });
        continue;
      }
      const cur = state.passes.get(id);
      if (!cur) {
        results.push({ id, status: 'rejected', code: 'NOT_FOUND' });
        continue;
      }
      if (cur.businessDate !== istDate(now())) {
        results.push({ id, status: 'rejected', code: 'DAY_LOCKED', pass: cur });
        continue;
      }
      if (item.op === 'void') {
        cur.isVoided = true;
        cur.voidReason = String(item.voidReason ?? '');
      } else if (typeof item.feePaise === 'number') {
        cur.feePaise = item.feePaise;
        cur.feeDiffers = item.feePaise !== feeOn(cur.vehicleTypeId, cur.businessDate);
      }
      cur.updatedAt = now().toISOString();
      state.appliedOps.add(opId);
      results.push({ id, status: 'accepted' });
    }
    return results;
  }

  /** Expected cash of a shift: non-voided ticket entries plus non-voided pass fees. */
  function shiftRow(date: string, shift: Shift) {
    const ticketsPaise = [...state.entries.values()]
      .filter((e) => e.businessDate === date && !e.isVoided && shiftOf(new Date(e.deviceCreatedAt)) === shift)
      .reduce((n, e) => n + e.amountPaise, 0);
    const passesPaise = [...state.passes.values()]
      .filter((p) => p.businessDate === date && !p.isVoided && p.shift === shift)
      .reduce((n, p) => n + p.feePaise, 0);
    const expectedPaise = ticketsPaise + passesPaise;
    const deposit = state.deposits.find((d) => d.date === date && d.shift === shift) ?? null;
    return {
      shift,
      ticketsPaise,
      passesPaise,
      expectedPaise,
      deposit,
      differencePaise: deposit ? deposit.amountPaise - expectedPaise : null,
      changedSinceDepositPaise: deposit ? expectedPaise - deposit.expectedAtRecordingPaise : null,
    };
  }


  /** Passes of a range under the dashboard filters (voided ones included), as the backend selects them. */
  function filteredPasses(u: URL, from: string, to: string): Pass[] {
    const types = u.searchParams.getAll('vehicleTypeId');
    const officers = u.searchParams.getAll('officerId');
    const shift = u.searchParams.get('shift');
    return [...state.passes.values()].filter(
      (p) =>
        p.businessDate >= from &&
        p.businessDate <= to &&
        (types.length === 0 || types.includes(p.vehicleTypeId)) &&
        (officers.length === 0 || officers.includes(p.officerId)) &&
        (!shift || p.shift === shift),
    );
  }

  /** The dashboard answer, computed from the passes, entries and deposits the mock holds (voided passes out of every total). */
  function dashboard(u: URL) {
    const from = u.searchParams.get('from')!;
    const to = u.searchParams.get('to')!;
    const days = daysBetween(from, to);
    const bucket = days <= 31 ? 'day' : days <= 182 ? 'week' : 'month';
    const prevTo = addDaysIso(from, -1);
    const prevFrom = addDaysIso(prevTo, -(days - 1));
    const shiftFilter = u.searchParams.get('shift');

    const kpis = (f: string, t: string) => {
      const live = filteredPasses(u, f, t).filter((p) => !p.isVoided);
      const rows = [];
      for (let d = f; d <= t; d = addDaysIso(d, 1)) for (const sh of ['morning', 'evening'] as const) if (!shiftFilter || shiftFilter === sh) rows.push({ date: d, ...shiftRow(d, sh) });
      const withDeposit = rows.filter((r) => r.deposit);
      return {
        rows,
        live,
        kpis: {
          collectionPaise: live.reduce((n, p) => n + p.feePaise, 0),
          passes: live.length,
          depositedPaise: withDeposit.reduce((n, r) => n + r.deposit!.amountPaise, 0),
          expectedPaise: rows.reduce((n, r) => n + r.expectedPaise, 0),
          differencePaise: withDeposit.reduce((n, r) => n + r.differencePaise!, 0),
          shiftsNotDeposited: rows.filter((r) => !r.deposit && r.expectedPaise > 0).length,
          voids: filteredPasses(u, f, t).filter((p) => p.isVoided).length,
          feeDiffers: live.filter((p) => p.feeDiffers).length,
          ticketsPaise: rows.reduce((n, r) => n + r.ticketsPaise, 0),
        },
      };
    };
    const cur = kpis(from, to);
    const prev = kpis(prevFrom, prevTo);

    const starts: string[] = [];
    for (let d = bucketStart(from, bucket); d <= to; d = bucket === 'day' ? addDaysIso(d, 1) : bucket === 'week' ? addDaysIso(d, 7) : bucketStart(addDaysIso(d, 32), 'month')) starts.push(d);
    const series = starts.map((start) => {
      const inBucket = cur.live.filter((p) => bucketStart(p.businessDate, bucket) === start);
      return { start, collectionPaise: inBucket.reduce((n, p) => n + p.feePaise, 0), passes: inBucket.length };
    });

    const group = (key: (p: Pass) => string, name: (p: Pass) => string, idField: 'vehicleTypeId' | 'officerId') =>
      [...new Set(cur.live.map(key))]
        .map((id) => {
          const list = cur.live.filter((p) => key(p) === id);
          return { [idField]: id, name: name(list[0]!), passes: list.length, collectionPaise: list.reduce((n, p) => n + p.feePaise, 0) };
        })
        .sort((a, b) => b.collectionPaise - a.collectionPaise || a.name.localeCompare(b.name));

    const issues = filteredPasses(u, from, to)
      .filter((p) => p.isVoided || p.feeDiffers)
      .sort((a, b) => b.deviceCreatedAt.localeCompare(a.deviceCreatedAt))
      .slice(0, 20)
      .map((p) => ({
        passId: p.id,
        date: p.businessDate,
        time: istClock(new Date(p.deviceCreatedAt)),
        regNo: p.regNoSnapshot,
        type: p.vehicleTypeNameSnapshot,
        kind: p.isVoided ? 'void' : 'feeDiffers',
        feePaise: p.feePaise,
        officer: p.officerNameSnapshot,
      }));

    return {
      from,
      to,
      bucket,
      previous: { from: prevFrom, to: prevTo },
      ticketsIncluded: false,
      kpis: cur.kpis,
      previousKpis: prev.kpis,
      series,
      byType: group((p) => p.vehicleTypeId, (p) => p.vehicleTypeNameSnapshot, 'vehicleTypeId'),
      byHour: Array.from({ length: 24 }, (_, hour) => {
        const list = cur.live.filter((p) => Number(istClock(new Date(p.deviceCreatedAt)).slice(0, 2)) === hour);
        return { hour, passes: list.length, collectionPaise: list.reduce((n, p) => n + p.feePaise, 0) };
      }),
      byOfficer: group((p) => p.officerId, (p) => p.officerNameSnapshot, 'officerId'),
      deposits: cur.rows
        .map((r) => ({ date: r.date, shift: r.shift, expectedPaise: r.expectedPaise, depositedPaise: r.deposit?.amountPaise ?? null, differencePaise: r.differencePaise }))
        .sort((a, b) => b.date.localeCompare(a.date) || (a.shift === b.shift ? 0 : a.shift === 'evening' ? -1 : 1)),
      issues,
    };
  }

  /** The CSV of the filtered passes (voided included), with the BOM, columns and ordering of the backend export. */
  function passesCsv(u: URL): string {
    const from = u.searchParams.get('from')!;
    const to = u.searchParams.get('to')!;
    const quote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = filteredPasses(u, from, to).sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.deviceCreatedAt.localeCompare(b.deviceCreatedAt) || a.id.localeCompare(b.id));
    const lines = rows.map((p) =>
      [
        p.businessDate,
        istClock(new Date(p.deviceCreatedAt)),
        p.shift === 'morning' ? 'Morning' : 'Evening',
        p.regNoSnapshot ?? '',
        p.vehicleTypeNameSnapshot,
        (p.feePaise / 100).toFixed(2),
        p.feeDiffers ? 'Yes' : 'No',
        p.isVoided ? 'Voided' : 'Active',
        p.voidReason ?? '',
        p.officerNameSnapshot,
        p.id,
      ]
        .map(quote)
        .join(','),
    );
    return `\uFEFF${['Date', 'Time (IST)', 'Shift', 'Registration', 'Vehicle type', 'Fee (₹)', 'Fee differs', 'Status', 'Void reason', 'Officer', 'Pass ID'].join(',')}\r\n${lines.map((l) => `${l}\r\n`).join('')}`;
  }

  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, accept',
    'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
    'access-control-expose-headers': 'Content-Disposition',
  };
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  const problem = (route: Route, status: number, code: string) => json(route, status, { status, code, detail: code });

  const roleOf = (req: Request): 'Officer' | 'Admin' | null => {
    const a = req.headers()['authorization'];
    return a === `Bearer ${OFFICER_TOKEN}` ? 'Officer' : a === `Bearer ${ADMIN_TOKEN}` ? 'Admin' : null;
  };
  const pair = (role: 'Officer' | 'Admin') => ({
    accessToken: role === 'Admin' ? ADMIN_TOKEN : OFFICER_TOKEN,
    refreshToken: `refresh-${role.toLowerCase()}`,
    role,
    expiresAt: new Date(now().getTime() + 30 * 60_000).toISOString(),
  });

  async function handle(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return void (await route.fulfill({ status: 204, headers: cors }));
    const u = new URL(req.url());
    const path = u.pathname;
    const method = req.method();
    const body = req.postData() ? (JSON.parse(req.postData()!) as Record<string, unknown>) : undefined;

    if (method === 'POST' && path === '/api/auth/login') {
      const name = String(body?.username ?? '');
      state.logins.push(name);
      if (body?.password !== (name === 'admin' ? state.adminPassword : 'pw-test')) return problem(route, 401, 'UNAUTHORIZED');
      return json(route, 200, pair(name === 'admin' ? 'Admin' : 'Officer'));
    }
    if (method === 'POST' && path === '/api/auth/refresh') {
      const t = String(body?.refreshToken ?? '');
      return t === 'refresh-admin' ? json(route, 200, pair('Admin')) : t === 'refresh-officer' ? json(route, 200, pair('Officer')) : problem(route, 401, 'UNAUTHORIZED');
    }
    if (method === 'POST' && path === '/api/auth/logout') return void (await route.fulfill({ status: 204, headers: cors }));

    const role = roleOf(req);
    if (!role) return problem(route, 401, 'UNAUTHORIZED');

    if (method === 'POST' && path === '/api/sync/push') {
      if (role !== 'Officer') return problem(route, 403, 'FORBIDDEN');
      const push = body as unknown as PushBody;
      state.pushes.push(push);
      const results = processPush(push);
      if (state.loseNextPushAnswer) {
        state.loseNextPushAnswer = false;
        return void (await route.abort('connectionreset')); // applied, but the phone never hears it
      }
      return json(route, 200, { results });
    }
    if (method === 'GET' && path === '/api/sync/pull') {
      if (role !== 'Officer') return problem(route, 403, 'FORBIDDEN');
      state.pulls++;
      const yesterday = istDate(new Date(now().getTime() - 86_400_000));
      // The v2 members only when asked for with ?v=2 (contract section 7.2), as the real server.
      const v2 = u.searchParams.get('v') === '2';
      const v1 = {
        serverTime: now().toISOString(),
        businessDate: state.businessDate,
        buses: [...state.buses.values()],
        officers: [...state.officers.values()].filter((o) => o.isActive).map(({ id, name }) => ({ id, name })),
        entries: [...state.entries.values()]
          .filter((e) => e.businessDate === state.businessDate || e.businessDate === yesterday)
          .map((e) => (v2 ? { ...e, shift: shiftOf(new Date(e.deviceCreatedAt)) } : e)),
      };
      if (!v2) return json(route, 200, v1);
      return json(route, 200, {
        ...v1,
        vehicleTypes: [...state.vehicleTypes.values()].sort((a, b) => a.sortOrder - b.sortOrder),
        feeHistory: [...state.feeHistory].reverse(),
        vehicles: [...state.vehicles.values()].filter((v) => v.isActive),
        passes: [...state.passes.values()]
          .filter((p) => p.businessDate === state.businessDate || p.businessDate === yesterday)
          .sort((a, b) => b.deviceCreatedAt.localeCompare(a.deviceCreatedAt)),
      });
    }

    // Fee list: both roles, online only.
    if (method === 'GET' && path === '/api/fees') {
      return json(route, 200, { types: [...state.vehicleTypes.values()].sort((a, b) => a.sortOrder - b.sortOrder), history: [...state.feeHistory].reverse() });
    }
    if (method === 'POST' && path === '/api/fees/changes') {
      const typeId = String(body?.vehicleTypeId ?? '');
      const fee = body?.feePaise;
      const from = String(body?.effectiveFrom ?? '');
      if (!state.vehicleTypes.has(typeId)) return problem(route, 404, 'NOT_FOUND');
      if (!Number.isInteger(fee) || (fee as number) < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(from) || from < istDate(now())) return problem(route, 400, 'VALIDATION');
      const officer = typeof body?.officerId === 'string' ? state.officers.get(body.officerId) : undefined;
      const row: FeeRow = {
        id: randomUUID(),
        vehicleTypeId: typeId,
        feePaise: fee as number,
        effectiveFrom: from,
        changedByRole: role,
        officerName: role === 'Officer' ? (officer?.name ?? null) : null,
        reason: typeof body?.reason === 'string' ? body.reason : null,
        createdAt: now().toISOString(),
      };
      state.feeHistory.push(row);
      return json(route, 201, row);
    }

    if (path.startsWith('/api/admin/')) {
      if (role !== 'Admin') return problem(route, 403, 'FORBIDDEN');
      if (method === 'PUT' && path === '/api/admin/admin-password') {
        if (body?.currentPassword !== state.adminPassword) return problem(route, 400, 'WRONG_PASSWORD');
        state.adminPassword = String(body?.newPassword);
        return void (await route.fulfill({ status: 204, headers: cors }));
      }
      if (method === 'GET' && path === '/api/admin/entries') {
        const date = u.searchParams.get('date') ?? '';
        const entries = [...state.entries.values()].filter((e) => e.businessDate === date);
        const live = entries.filter((e) => !e.isVoided);
        return json(route, 200, {
          date,
          entries,
          totals: {
            entryCount: live.length,
            tickets: live.reduce((n, e) => n + e.tickets, 0),
            amountPaise: live.reduce((n, e) => n + e.amountPaise, 0),
          },
        });
      }
      const m = /^\/api\/admin\/entries\/([^/]+)(\/void)?$/.exec(path);
      if (m) {
        const e = state.entries.get(m[1]!);
        if (!e) return problem(route, 404, 'NOT_FOUND');
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
        if (!reason) return problem(route, 400, 'VALIDATION');
        const old = { regNoSnapshot: e.regNoSnapshot, tickets: e.tickets, amountPaise: e.amountPaise };
        if (m[2] && method === 'POST') {
          e.isVoided = true;
          e.voidReason = reason;
          e.updatedAt = now().toISOString();
          audit(e, 'AdminVoid', 'Admin', old, { isVoided: true }, reason);
          return json(route, 200, e);
        }
        if (!m[2] && method === 'PUT') {
          if (typeof body?.tickets === 'number') e.tickets = body.tickets;
          if (typeof body?.amountPaise === 'number') e.amountPaise = body.amountPaise;
          e.updatedAt = now().toISOString();
          audit(e, 'AdminUpdate', 'Admin', old, { regNoSnapshot: e.regNoSnapshot, tickets: e.tickets, amountPaise: e.amountPaise }, reason);
          return json(route, 200, e);
        }
      }
      if (method === 'GET' && path === '/api/admin/audit') {
        const id = u.searchParams.get('entityId');
        return json(route, 200, state.audit.filter((a) => !id || a.entityId === id));
      }
      if (method === 'GET' && path === '/api/admin/dashboard') {
        state.dashboardRequests.push(u.search);
        return json(route, 200, dashboard(u));
      }
      if (method === 'GET' && path === '/api/admin/passes/export') {
        state.exportRequests.push(u.search);
        const name = `passes_${u.searchParams.get('from')}_${u.searchParams.get('to')}.csv`;
        return void (await route.fulfill({
          status: 200,
          headers: { ...cors, 'content-disposition': `attachment; filename="${name}"` },
          contentType: 'text/csv; charset=utf-8',
          body: passesCsv(u),
        }));
      }
      if (method === 'GET' && path === '/api/admin/passes') {
        const date = u.searchParams.get('date') ?? '';
        const only = u.searchParams.get('feeDiffers');
        const day = [...state.passes.values()].filter((p) => p.businessDate === date).sort((a, b) => b.deviceCreatedAt.localeCompare(a.deviceCreatedAt));
        const live = day.filter((p) => !p.isVoided);
        const sum = (list: Pass[]) => list.reduce((n, p) => n + p.feePaise, 0);
        return json(route, 200, {
          date,
          passes: only === null ? day : day.filter((p) => p.feeDiffers === (only === 'true')),
          totals: {
            count: live.length,
            feePaise: sum(live),
            byType: [...state.vehicleTypes.values()]
              .map((ty) => ({ vehicleTypeId: ty.id, vehicleTypeName: ty.name, list: live.filter((p) => p.vehicleTypeId === ty.id) }))
              .filter((x) => x.list.length > 0)
              .map((x) => ({ vehicleTypeId: x.vehicleTypeId, vehicleTypeName: x.vehicleTypeName, count: x.list.length, feePaise: sum(x.list) })),
            byShift: (['morning', 'evening'] as const).map((sh) => ({ shift: sh, count: live.filter((p) => p.shift === sh).length, feePaise: sum(live.filter((p) => p.shift === sh)) })),
          },
        });
      }
      if (method === 'GET' && /^\/api\/admin\/passes\/[^/]+\/audit$/.test(path)) return json(route, 200, []);
      if (method === 'GET' && path === '/api/admin/vehicles') return json(route, 200, [...state.vehicles.values()]);
      if (method === 'GET' && path === '/api/admin/shifts') {
        const date = u.searchParams.get('date') ?? '';
        return json(route, 200, { date, shifts: [shiftRow(date, 'morning'), shiftRow(date, 'evening')] });
      }
      if (method === 'POST' && path === '/api/admin/deposits') {
        const date = String(body?.date ?? '');
        const shift = body?.shift === 'morning' || body?.shift === 'evening' ? body.shift : null;
        const amount = body?.amountPaise;
        if (!shift || !Number.isInteger(amount) || (amount as number) < 0 || date > istDate(now())) return problem(route, 400, 'VALIDATION');
        if (state.deposits.some((d) => d.date === date && d.shift === shift)) return problem(route, 409, 'CONFLICT');
        const stamp = now().toISOString();
        const d: Deposit = {
          id: randomUUID(),
          date,
          shift,
          amountPaise: amount as number,
          expectedAtRecordingPaise: shiftRow(date, shift).expectedPaise,
          note: typeof body?.note === 'string' ? body.note : null,
          recordedAt: stamp,
          updatedAt: stamp,
        };
        state.deposits.push(d);
        return json(route, 201, d);
      }
      const dep = /^\/api\/admin\/deposits\/([^/]+)$/.exec(path);
      if (dep && method === 'PUT') {
        const d = state.deposits.find((x) => x.id === dep[1]);
        if (!d) return problem(route, 404, 'NOT_FOUND');
        const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
        if (!reason || !Number.isInteger(body?.amountPaise)) return problem(route, 400, 'VALIDATION');
        d.amountPaise = body!.amountPaise as number;
        d.note = typeof body?.note === 'string' ? body.note : null;
        d.expectedAtRecordingPaise = shiftRow(d.date, d.shift).expectedPaise; // re-snapshot, as the server (7.4)
        d.updatedAt = now().toISOString();
        return json(route, 200, d);
      }
      if (method === 'GET' && path === '/api/admin/rejected-items') return json(route, 200, []);
      if (method === 'GET' && path === '/api/admin/buses') return json(route, 200, [...state.buses.values()]);
      if (method === 'GET' && path === '/api/admin/officers') return json(route, 200, [...state.officers.values()]);
    }
    return problem(route, 404, 'NOT_FOUND');
  }

  /**
   * Answers the fake origin for a whole context. `context.route` (not `page.route`) so that requests the
   * service worker makes for Background Sync are answered too.
   */
  async function install(context: BrowserContext): Promise<void> {
    await context.route(`${API}/**`, (route) => handle(route));
  }

  return { state, install, seedEntry, seedVehicle, seedPass, pushedCreateIds, pushedPassCreateIds, pushedSetTypes, feeOn };
}

export type MockApi = ReturnType<typeof createMockApi>;

/** Signs in on the login screen. */
export async function signIn(page: Page, username: string, password = 'pw-test'): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Counter sign-in and choosing the officer on duty from the list the first pull brought. */
export async function startDuty(page: Page, officer = 'Rakesh Kumar'): Promise<void> {
  await signIn(page, 'counter');
  await page.getByRole('button', { name: new RegExp(officer) }).click();
  await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
}

/** The service worker is installed, active and controlling this page (reloads once if it only just claimed). */
export async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

/** New entry for a registration search text, tickets and rupees, then Save (back to Today). */
export async function addEntry(page: Page, reg: string, tickets: string, rupees: string): Promise<void> {
  await page.getByRole('link', { name: 'New entry' }).click();
  await page.getByLabel('Bus registration number').fill(reg);
  await page.getByRole('button', { name: new RegExp(reg, 'i') }).first().click();
  await page.getByLabel('Tickets').fill(tickets);
  await page.getByLabel('Amount (₹)').fill(rupees);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
}
