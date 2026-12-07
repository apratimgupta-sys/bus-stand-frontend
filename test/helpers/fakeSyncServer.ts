import { http, HttpResponse } from 'msw';
import { istDate } from '@/core/businessDate';
import { nameKey, regKey } from '@/core/keys';
import type { PullResponse, PushRequest, PushResult, ServerEntry } from '@/sync/types';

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
  };

  const resolveBus = (id: string) => state.busAlias.get(id) ?? id;
  const resolveOfficer = (id: string) => state.officerAlias.get(id) ?? id;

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
    return results;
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
      const body: PullResponse = {
        serverTime: state.serverTime ? state.serverTime() : new Date().toISOString(),
        businessDate: state.businessDate,
        buses: [...state.buses.values()].map((b) => ({ ...b })),
        officers: [...state.officers.values()].filter((o) => o.isActive).map(({ id, name }) => ({ id, name })),
        entries: [...state.entries.values()]
          .filter((e) => e.businessDate === state.businessDate || e.businessDate === yesterday)
          .map(wireEntry),
      };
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
