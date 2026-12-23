import { http, HttpResponse } from 'msw';
import { istDate } from '@/core/businessDate';
import { feeFor } from '@/core/fees';
import { nameKey, regKey } from '@/core/keys';
import { shiftOf } from '@/core/shift';
import type {
  PullFeeRow,
  PullResponse,
  PullVehicleType,
  PushRequest,
  PushResult,
  ServerEntry,
  ServerPass,
} from '@/sync/types';

export const BASE = 'http://api.test';

interface SBus {
  id: string;
  regNo: string;
  busType: number;
  isActive: boolean;
}
interface SOfficer {
  id: string;
  name: string;
  isActive: boolean;
}
interface SVehicle {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  isActive: boolean;
}

/** What the next push answers instead of processing normally. `lost` stores the push, then drops the answer. */
export type PushFault = 'network' | 'lost' | { status: number; code: string } | { results: unknown };

/**
 * In-memory stand-in for the backend's push and pull (port of the phone app's test helper), following
 * backend/docs/sync-contract.md: officers, then buses, then entries; aliases on key match; opId replay
 * protection; DAY_LOCKED for update/void of an entry from an earlier IST day. Business date = IST date of
 * deviceCreatedAt (the clock-suspect rules are not modelled). Also answers sign-in with token `access-1`.
 */
export function createFakeSyncServer(opts: { businessDate: string; token?: string }) {
  const state = {
    businessDate: opts.businessDate,
    token: opts.token ?? 'access-1',
    buses: new Map<string, SBus>(),
    officers: new Map<string, SOfficer>(),
    busAlias: new Map<string, string>(),
    officerAlias: new Map<string, string>(),
    entries: new Map<string, ServerEntry>(),
    appliedOps: new Set<string>(),
    /** Every push body received, in order. */
    pushes: [] as PushRequest[],
    pulls: 0,
    /** The `v` query value of every pull, in order (null when absent). */
    pullVersions: [] as (string | null)[],
    /** Queued answers for the next pushes/pulls; null = answer normally. */
    pushFaults: [] as (PushFault | null)[],
    pullFaults: [] as (PushFault | null)[],
    /** Runs while a push is being answered (after it was received). */
    onPush: undefined as undefined | ((n: number) => void | Promise<void>),
    onPull: undefined as undefined | (() => void | Promise<void>),
    /** Leave `entry` out of rejected update/void results. */
    omitRejectedEntry: false,
    /** The pull's serverTime; default: the real clock at the moment of the pull. */
    serverTime: undefined as undefined | (() => string),
    // --- v2 (sync contract section 7). With `v2` false the pull answers exactly as a v1 server.
    v2: false,
    vehicleTypes: [] as PullVehicleType[],
    feeHistory: [] as PullFeeRow[],
    vehicles: new Map<string, SVehicle>(),
    vehicleAlias: new Map<string, string>(),
    passes: new Map<string, ServerPass>(),
    /** Leave `pass` out of rejected pass update/void results. */
    omitRejectedPass: false,
  };

  const resolveBus = (id: string) => state.busAlias.get(id) ?? id;
  const resolveOfficer = (id: string) => state.officerAlias.get(id) ?? id;
  const resolveVehicle = (id: string) => state.vehicleAlias.get(id) ?? id;
  const typeName = (id: string) => state.vehicleTypes.find((t) => t.id === id)?.name;
  const feeDiffers = (typeId: string, date: string, feePaise: number) => feeFor(state.feeHistory, typeId, date) !== feePaise;

  function processPush(body: PushRequest): PushResult[] {
    const results: PushResult[] = [];
    for (const o of body.officers as { id: string; name: string }[]) {
      if (state.officers.has(o.id)) results.push({ id: o.id, status: 'duplicate' });
      else if (state.officerAlias.has(o.id)) {
        results.push({ id: o.id, status: 'duplicate', canonicalId: state.officerAlias.get(o.id) });
      } else {
        const same = [...state.officers.values()].find((x) => nameKey(x.name) === nameKey(o.name));
        if (same) {
          state.officerAlias.set(o.id, same.id);
          same.isActive = true;
          results.push({ id: o.id, status: 'merged', canonicalId: same.id });
        } else {
          state.officers.set(o.id, { id: o.id, name: o.name.trim(), isActive: true });
          results.push({ id: o.id, status: 'accepted' });
        }
      }
    }
    for (const b of body.buses as { id: string; regNo: string; busType: number }[]) {
      if (state.buses.has(b.id)) results.push({ id: b.id, status: 'duplicate' });
      else if (state.busAlias.has(b.id)) {
        results.push({ id: b.id, status: 'duplicate', canonicalId: state.busAlias.get(b.id) });
      } else {
        const same = [...state.buses.values()].find((x) => regKey(x.regNo) === regKey(b.regNo));
        if (same) {
          state.busAlias.set(b.id, same.id);
          same.isActive = true;
          results.push({ id: b.id, status: 'merged', canonicalId: same.id });
        } else {
          state.buses.set(b.id, { id: b.id, regNo: b.regNo.trim(), busType: b.busType, isActive: true });
          results.push({ id: b.id, status: 'accepted' });
        }
      }
    }
    for (const e of body.entries as Record<string, unknown>[]) {
      const id = e.id as string;
      if (e.op === 'create') {
        if (state.entries.has(id)) {
          results.push({ id, status: 'duplicate' });
          continue;
        }
        const bus = state.buses.get(resolveBus(e.busId as string));
        const officer = state.officers.get(resolveOfficer(e.officerId as string));
        if (!bus || !officer) {
          results.push({ id, status: 'rejected', code: 'VALIDATION' });
          continue;
        }
        state.entries.set(id, {
          id,
          busId: bus.id,
          officerId: officer.id,
          regNoSnapshot: bus.regNo,
          busTypeSnapshot: bus.busType,
          officerNameSnapshot: officer.name,
          tickets: e.tickets as number,
          amountPaise: e.amountPaise as number,
          businessDate: istDate(new Date(e.deviceCreatedAt as string)),
          deviceCreatedAt: e.deviceCreatedAt as string,
          isVoided: false,
          voidReason: null,
        });
        results.push({ id, status: 'accepted' });
        continue;
      }
      const opId = e.opId as string;
      if (state.appliedOps.has(opId)) {
        results.push({ id, status: 'duplicate' });
        continue;
      }
      const current = state.entries.get(id);
      if (!current) {
        results.push({ id, status: 'rejected', code: 'NOT_FOUND' });
        continue;
      }
      if (current.businessDate !== state.businessDate) {
        results.push({
          id,
          status: 'rejected',
          code: 'DAY_LOCKED',
          ...(state.omitRejectedEntry ? {} : { entry: wireEntry(current) }),
        });
        continue;
      }
      if (e.op === 'void') {
        if (!current.isVoided) {
          current.isVoided = true;
          current.voidReason = e.voidReason as string;
        }
      } else {
        if (e.busId) {
          const bus = state.buses.get(resolveBus(e.busId as string))!;
          current.busId = bus.id;
          current.regNoSnapshot = bus.regNo;
          current.busTypeSnapshot = bus.busType;
        }
        if (typeof e.tickets === 'number') current.tickets = e.tickets;
        if (typeof e.amountPaise === 'number') current.amountPaise = e.amountPaise;
      }
      state.appliedOps.add(opId);
      results.push({ id, status: 'accepted' });
    }
    processV2(body, results);
    return results;
  }

  /** Vehicles, then passes (contract 7.1), after the v1 arrays. */
  function processV2(body: PushRequest, results: PushResult[]): void {
    for (const v of (body.vehicles ?? []) as { op?: string; id: string; regNo: string; vehicleTypeId: string }[]) {
      if (v.op === 'setType') {
        const target = state.vehicles.get(resolveVehicle(v.id));
        if (!target || !typeName(v.vehicleTypeId)) results.push({ id: v.id, status: 'rejected', code: 'VALIDATION' });
        else {
          target.vehicleTypeId = v.vehicleTypeId;
          results.push({ id: v.id, status: 'accepted' });
        }
        continue;
      }
      if (state.vehicles.has(v.id)) results.push({ id: v.id, status: 'duplicate' });
      else if (state.vehicleAlias.has(v.id)) {
        results.push({ id: v.id, status: 'duplicate', canonicalId: state.vehicleAlias.get(v.id) });
      } else if (!typeName(v.vehicleTypeId) || regKey(v.regNo).length === 0) {
        results.push({ id: v.id, status: 'rejected', code: 'VALIDATION' });
      } else {
        const same = [...state.vehicles.values()].find((x) => regKey(x.regNo) === regKey(v.regNo));
        if (same) {
          state.vehicleAlias.set(v.id, same.id);
          same.isActive = true; // keeps its own type
          results.push({ id: v.id, status: 'merged', canonicalId: same.id });
        } else {
          state.vehicles.set(v.id, { id: v.id, regNo: v.regNo.trim(), vehicleTypeId: v.vehicleTypeId, isActive: true });
          results.push({ id: v.id, status: 'accepted' });
        }
      }
    }
    for (const p of (body.passes ?? []) as Record<string, unknown>[]) {
      const id = p.id as string;
      if (p.op === 'create') {
        if (state.passes.has(id)) {
          results.push({ id, status: 'duplicate' });
          continue;
        }
        // No vehicleId: a pass saved without a registration.
        const vehicle = p.vehicleId == null ? null : state.vehicles.get(resolveVehicle(p.vehicleId as string));
        const officer = state.officers.get(resolveOfficer(p.officerId as string));
        const name = typeName(p.vehicleTypeId as string);
        if (vehicle === undefined || !officer || !name) {
          results.push({ id, status: 'rejected', code: 'VALIDATION' });
          continue;
        }
        const at = new Date(p.deviceCreatedAt as string);
        const businessDate = istDate(at);
        state.passes.set(id, {
          id,
          vehicleId: vehicle?.id ?? null,
          regNoSnapshot: vehicle?.regNo ?? null,
          vehicleTypeId: p.vehicleTypeId as string,
          vehicleTypeNameSnapshot: name,
          feePaise: p.feePaise as number,
          feeDiffers: feeDiffers(p.vehicleTypeId as string, businessDate, p.feePaise as number),
          officerId: officer.id,
          officerNameSnapshot: officer.name,
          businessDate,
          shift: shiftOf(at),
          deviceCreatedAt: serverTime(p.deviceCreatedAt as string),
          isVoided: false,
          voidReason: null,
          updatedAt: serverTime(p.deviceCreatedAt as string),
        });
        results.push({ id, status: 'accepted' });
        continue;
      }
      const opId = p.opId as string;
      if (state.appliedOps.has(opId)) {
        results.push({ id, status: 'duplicate' });
        continue;
      }
      const current = state.passes.get(id);
      if (!current) {
        results.push({ id, status: 'rejected', code: 'NOT_FOUND' });
        continue;
      }
      if (current.businessDate !== state.businessDate) {
        results.push({ id, status: 'rejected', code: 'DAY_LOCKED', ...(state.omitRejectedPass ? {} : { pass: { ...current } }) });
        continue;
      }
      if (p.op === 'void') {
        current.isVoided = true;
        current.voidReason = p.voidReason as string;
      } else {
        if (p.vehicleId) {
          const vehicle = state.vehicles.get(resolveVehicle(p.vehicleId as string))!;
          current.vehicleId = vehicle.id;
          current.regNoSnapshot = vehicle.regNo;
          current.vehicleTypeId = vehicle.vehicleTypeId;
        }
        if (p.vehicleTypeId) current.vehicleTypeId = p.vehicleTypeId as string;
        current.vehicleTypeNameSnapshot = typeName(current.vehicleTypeId) ?? current.vehicleTypeNameSnapshot;
        if (typeof p.feePaise === 'number') current.feePaise = p.feePaise;
        current.feeDiffers = feeDiffers(current.vehicleTypeId, current.businessDate, current.feePaise);
      }
      state.appliedOps.add(opId);
      results.push({ id, status: 'accepted' });
    }
  }

  function authorised(request: Request) {
    return request.headers.get('authorization') === `Bearer ${state.token}`;
  }

  const unauthorised = () => HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 });

  function answerFault(f: Exclude<PushFault, 'lost'>) {
    if (f === 'network') return HttpResponse.error();
    if ('results' in f) return HttpResponse.json({ results: f.results });
    return HttpResponse.json({ code: f.code, detail: 'fault' }, { status: f.status });
  }

  const handlers = [
    http.post(`${BASE}/api/auth/login`, () =>
      HttpResponse.json({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        role: 'Officer',
        expiresAt: '2026-12-03T10:30:00Z',
      }),
    ),
    http.post(`${BASE}/api/sync/push`, async ({ request }) => {
      if (!authorised(request)) return unauthorised();
      const body = (await request.json()) as PushRequest;
      state.pushes.push(body);
      await state.onPush?.(state.pushes.length);
      const fault = state.pushFaults.shift();
      if (fault && fault !== 'lost') return answerFault(fault);
      const results = processPush(body);
      if (fault === 'lost') return HttpResponse.error();
      return HttpResponse.json({ results });
    }),
    http.get(`${BASE}/api/sync/pull`, async ({ request }) => {
      if (!authorised(request)) return unauthorised();
      state.pulls++;
      await state.onPull?.();
      const fault = state.pullFaults.shift();
      if (fault && fault !== 'lost') return answerFault(fault);
      const yesterday = new Date(new Date(`${state.businessDate}T00:00:00Z`).getTime() - 86_400_000)
        .toISOString()
        .slice(0, 10);
      const inWindow = (d: string) => d === state.businessDate || d === yesterday;
      // A v2 server answers v2 only when asked with ?v=2 (contract section 7.2).
      const v2 = state.v2 && new URL(request.url).searchParams.get('v') === '2';
      state.pullVersions.push(new URL(request.url).searchParams.get('v'));
      const body: PullResponse = {
        serverTime: state.serverTime ? state.serverTime() : new Date().toISOString(),
        businessDate: state.businessDate,
        buses: [...state.buses.values()].map((b) => ({ ...b })),
        officers: [...state.officers.values()].filter((o) => o.isActive).map(({ id, name }) => ({ id, name })),
        entries: [...state.entries.values()]
          .filter((e) => inWindow(e.businessDate))
          .map((e) => (v2 ? { ...wireEntry(e), shift: shiftOf(new Date(e.deviceCreatedAt)) } : wireEntry(e))),
      };
      if (v2) {
        Object.assign(body, {
          vehicleTypes: state.vehicleTypes.map((t) => ({ ...t })),
          feeHistory: state.feeHistory.map((f) => ({ ...f })),
          vehicles: [...state.vehicles.values()].filter((v) => v.isActive).map((v) => ({ ...v })),
          passes: [...state.passes.values()].filter((p) => inWindow(p.businessDate)).map((p) => ({ ...p })),
        });
      }
      return HttpResponse.json(body);
    }),
  ];

  return { state, handlers };
}

/** The server writes timestamps the .NET way: offset +00:00, no trailing zero milliseconds. */
export function serverTime(iso: string): string {
  return new Date(iso).toISOString().replace(/\.000Z$/, '+00:00').replace(/Z$/, '+00:00');
}

function wireEntry(e: ServerEntry): ServerEntry {
  // The real EntryDto also carries these three; the client does not use them but must accept them.
  const at = serverTime(e.deviceCreatedAt);
  return { ...e, deviceCreatedAt: at, clockSuspect: false, serverReceivedAt: at, updatedAt: at } as ServerEntry;
}

/** A minimal Web Locks manager with `ifAvailable` semantics (jsdom has none). Exclusive locks only. */
export function fakeLockManager() {
  const held = new Set<string>();
  return {
    held,
    async request<T>(
      name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: { name: string } | null) => Promise<T> | T,
    ): Promise<T> {
      if (held.has(name)) {
        if (options.ifAvailable) return callback(null);
        throw new Error('fakeLockManager: waiting for a lock is not modelled');
      }
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
}

/** Installs `navigator.locks` (or removes it with `undefined`) for one test; returns the restore function. */
export function setNavigatorLocks(locks: unknown): () => void {
  const before = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true, writable: true });
  return () => {
    if (before) Object.defineProperty(navigator, 'locks', before);
    else delete (navigator as unknown as { locks?: unknown }).locks;
  };
}

/** A Web Locks manager that queues: one holder per name, the next when it is done; a waiting request can be aborted. */
export function queueLockManager() {
  const queues = new Map<string, (() => void)[]>();
  const requested: string[] = [];
  const next = (name: string) => {
    const queue = queues.get(name)!;
    const start = queue.shift();
    if (start) start();
    else queues.delete(name);
  };
  return {
    /** Every name asked for, in order. */
    requested,
    isHeld: (name: string) => queues.has(name),
    async request<T>(name: string, options: { signal?: AbortSignal }, callback: (lock: { name: string }) => Promise<T> | T): Promise<T> {
      requested.push(name);
      const queue = queues.get(name);
      if (!queue) queues.set(name, []);
      else {
        await new Promise<void>((resolve, reject) => {
          queue.push(resolve);
          options.signal?.addEventListener('abort', () => {
            const at = queue.indexOf(resolve);
            if (at < 0) return; // granted already: an abort changes nothing
            queue.splice(at, 1);
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
      }
      try {
        return await callback({ name });
      } finally {
        next(name);
      }
    },
  };
}
