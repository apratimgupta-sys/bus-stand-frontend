import { delay, http, HttpResponse } from 'msw';
import { shiftOf } from '@/core/shift';

export const BASE = 'http://api.test';

/** One entry as the admin API returns it (EntryDto). */
export interface FEntry {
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
export interface FBus {
  id: string;
  regNo: string;
  busType: number;
  isActive: boolean;
}
export interface FOfficer {
  id: string;
  name: string;
  isActive: boolean;
}
export interface FAudit {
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
export interface FRejected {
  id: number;
  itemId: string;
  kind: string;
  op: string;
  code: string;
  deviceId: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface FPass {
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
  shift: 'morning' | 'evening';
  deviceCreatedAt: string;
  isVoided: boolean;
  voidReason: string | null;
  updatedAt: string;
}
export interface FType {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}
export interface FFee {
  id: string;
  vehicleTypeId: string;
  feePaise: number;
  effectiveFrom: string;
  changedByRole: string;
  officerName: string | null;
  reason: string | null;
  createdAt: string;
}
export interface FDeposit {
  id: string;
  date: string;
  shift: 'morning' | 'evening';
  amountPaise: number;
  expectedAtRecordingPaise: number;
  note: string | null;
  recordedAt: string;
  updatedAt: string;
}
export interface FVehicle {
  id: string;
  regNo: string;
  vehicleTypeId: string;
  isActive: boolean;
}

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body?: Record<string, unknown>;
}

/**
 * In-memory stand-in for the admin REST API (backend/src/RmcBusStand.Api/Admin) as msw handlers: camelCase
 * JSON, ProblemDetails with a `code` on errors. Set `offline` to make every request fail like a dead connection.
 */
export function createFakeAdminServer() {
  const s = {
    offline: false,
    adminPassword: 'admin-old-1',
    /** The next this many requests are never answered (a sleeping server); the client times them out. */
    sleepFor: 0,
    /** Only requests on this "METHOD /path" sleep; every request when null. */
    sleepOn: null as string | null,
    /** How many requests were left unanswered so far. */
    sleeps: 0,
    entries: [] as FEntry[],
    buses: [] as FBus[],
    officers: [] as FOfficer[],
    audit: [] as FAudit[],
    rejected: [] as FRejected[],
    passes: [] as FPass[],
    types: [] as FType[],
    fees: [] as FFee[],
    deposits: [] as FDeposit[],
    vehicles: [] as FVehicle[],
    /** Features:TicketEntries on the server: ticket money counts in the expected cash (off: vehicle passes only). */
    ticketsCounted: true,
    /** The server's business date (IST). */
    today: '2026-12-03',
    calls: [] as Call[],
    /** Answer the next request on this "METHOD /path" with a problem instead. */
    failNext: new Map<string, { status: number; code: string }>(),
  };

  /** A write a minute after the server first stored the entry. */
  const later = (e: FEntry) => new Date(Date.parse(e.serverReceivedAt) + 60_000).toISOString();
  const problem = (status: number, code: string) => HttpResponse.json({ status, code, detail: code }, { status });

  const stamp = () => new Date(Date.now()).toISOString().replace('Z', '123+00:00');
  const expectedFor = (date: string, shift: 'morning' | 'evening') => {
    const tickets = s.entries
      .filter((e) => e.businessDate === date && !e.isVoided && shiftOf(new Date(e.deviceCreatedAt)) === shift)
      .reduce((n, e) => n + e.amountPaise, 0);
    const passes = s.passes.filter((p) => p.businessDate === date && !p.isVoided && p.shift === shift).reduce((n, p) => n + p.feePaise, 0);
    return { tickets, passes };
  };

  /** Fees, vehicle types, passes, vehicles, shifts and deposits (sync contract 7.4). */
  function handleV2(method: string, path: string, u: URL, body: Record<string, unknown> | undefined) {
    if (method === 'GET' && path === '/api/fees') return HttpResponse.json({ types: s.types, history: s.fees });
    if (method === 'POST' && path === '/api/fees/changes') {
      const effectiveFrom = String(body?.effectiveFrom ?? '');
      const type = s.types.find((x) => x.id === body?.vehicleTypeId);
      if (!type || typeof body?.feePaise !== 'number' || effectiveFrom < s.today) return problem(400, 'VALIDATION');
      const officer = s.officers.find((o) => o.id === body?.officerId);
      const row: FFee = {
        id: `fee-new-${s.fees.length}`,
        vehicleTypeId: type.id,
        feePaise: body.feePaise,
        effectiveFrom,
        changedByRole: officer ? 'Officer' : 'Admin',
        officerName: officer?.name ?? null,
        reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : null,
        createdAt: new Date(Date.now()).toISOString(),
      };
      s.fees.push(row);
      return HttpResponse.json(row, { status: 201 });
    }
    if (method === 'POST' && path === '/api/vehicle-types') {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (!name || typeof body?.feePaise !== 'number') return problem(400, 'VALIDATION');
      if (s.types.some((x) => x.name.toLowerCase() === name.toLowerCase())) return problem(409, 'CONFLICT');
      const type: FType = { id: `vt-new-${s.types.length}`, name, sortOrder: s.types.length + 1, isActive: true };
      s.types.push(type);
      const fee: FFee = { id: `fee-first-${s.types.length}`, vehicleTypeId: type.id, feePaise: body.feePaise, effectiveFrom: s.today, changedByRole: body.officerId ? 'Officer' : 'Admin', officerName: s.officers.find((o) => o.id === body.officerId)?.name ?? null, reason: null, createdAt: new Date(Date.now()).toISOString() };
      s.fees.push(fee);
      return HttpResponse.json({ ...type, fee }, { status: 201 });
    }
    const activeM = /^\/api\/vehicle-types\/([^/]+)\/active$/.exec(path);
    if (activeM && method === 'PUT') {
      const type = s.types.find((x) => x.id === activeM[1]);
      if (!type) return problem(404, 'NOT_FOUND');
      type.isActive = body?.isActive === true;
      return HttpResponse.json(type);
    }

    if (method === 'GET' && path === '/api/admin/passes') {
      const date = u.searchParams.get('date') ?? '';
      const day = s.passes.filter((p) => p.businessDate === date);
      const live = day.filter((p) => !p.isVoided);
      const only = u.searchParams.get('feeDiffers');
      const passes = only === null ? day : day.filter((p) => p.feeDiffers === (only === 'true'));
      const sum = (rows: FPass[]) => rows.reduce((n, p) => n + p.feePaise, 0);
      return HttpResponse.json({
        date,
        passes,
        totals: {
          count: live.length,
          feePaise: sum(live),
          byType: [...new Set(live.map((p) => p.vehicleTypeId))].map((id) => {
            const rows = live.filter((p) => p.vehicleTypeId === id);
            return { vehicleTypeId: id, vehicleTypeName: rows[0]!.vehicleTypeNameSnapshot, count: rows.length, feePaise: sum(rows) };
          }),
          byShift: (['morning', 'evening'] as const).map((shift) => {
            const rows = live.filter((p) => p.shift === shift);
            return { shift, count: rows.length, feePaise: sum(rows) };
          }),
        },
      });
    }
    const passM = /^\/api\/admin\/passes\/([^/]+)(\/void|\/audit)?$/.exec(path);
    if (passM) {
      const pass = s.passes.find((p) => p.id === passM[1]);
      if (!pass) return problem(404, 'NOT_FOUND');
      if (passM[2] === '/audit' && method === 'GET') {
        return HttpResponse.json([...s.audit.filter((a) => a.entity === 'Pass' && a.entityId === pass.id)].sort((a, b) => a.at.localeCompare(b.at)));
      }
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (!reason) return problem(400, 'VALIDATION');
      if (typeof body?.updatedAt === 'string' && body.updatedAt !== pass.updatedAt) return problem(409, 'CONFLICT');
      if (passM[2] === '/void' && method === 'POST') {
        pass.isVoided = true;
        pass.voidReason = reason;
        pass.updatedAt = stamp();
        return HttpResponse.json(pass);
      }
      if (!passM[2] && method === 'PUT') {
        if (pass.isVoided) return problem(400, 'VALIDATION');
        if (typeof body?.feePaise === 'number') pass.feePaise = body.feePaise;
        if (typeof body?.vehicleTypeId === 'string') {
          const type = s.types.find((x) => x.id === body.vehicleTypeId);
          if (!type) return problem(400, 'VALIDATION');
          pass.vehicleTypeId = type.id;
          pass.vehicleTypeNameSnapshot = type.name;
        }
        if (typeof body?.regNo === 'string') pass.regNoSnapshot = body.regNo.trim();
        pass.updatedAt = stamp();
        return HttpResponse.json(pass);
      }
    }
    if (method === 'GET' && path === '/api/admin/vehicles') {
      const norm = (x: string) => x.replace(/[^a-z0-9]/gi, '').toLowerCase();
      const key = norm(u.searchParams.get('q') ?? '');
      return HttpResponse.json([...s.vehicles].filter((v) => norm(v.regNo).includes(key)).sort((a, b) => a.regNo.localeCompare(b.regNo)).slice(0, 200));
    }
    const vehM = /^\/api\/admin\/vehicles\/([^/]+)$/.exec(path);
    if (vehM && method === 'PUT') {
      const v = s.vehicles.find((x) => x.id === vehM[1]);
      if (!v) return problem(404, 'NOT_FOUND');
      if (typeof body?.regNo === 'string') {
        const key = body.regNo.replace(/[^a-z0-9]/gi, '').toLowerCase();
        if (s.vehicles.some((x) => x.id !== v.id && x.regNo.replace(/[^a-z0-9]/gi, '').toLowerCase() === key)) return problem(409, 'CONFLICT');
        v.regNo = body.regNo;
      }
      if (typeof body?.vehicleTypeId === 'string') v.vehicleTypeId = body.vehicleTypeId;
      return HttpResponse.json(v);
    }

    if (method === 'GET' && path === '/api/admin/shifts') {
      const date = u.searchParams.get('date') ?? '';
      return HttpResponse.json({
        date,
        shifts: (['morning', 'evening'] as const).map((shift) => {
          const { tickets, passes } = expectedFor(date, shift);
          const expected = (s.ticketsCounted ? tickets : 0) + passes;
          const deposit = s.deposits.find((d) => d.date === date && d.shift === shift) ?? null;
          return {
            shift,
            ticketsPaise: tickets,
            passesPaise: passes,
            expectedPaise: expected,
            deposit,
            differencePaise: deposit ? deposit.amountPaise - expected : null,
            changedSinceDepositPaise: deposit ? expected - deposit.expectedAtRecordingPaise : null,
          };
        }),
      });
    }
    if (method === 'POST' && path === '/api/admin/deposits') {
      const date = String(body?.date ?? '');
      const shift = body?.shift === 'morning' || body?.shift === 'evening' ? body.shift : null;
      if (!shift || typeof body?.amountPaise !== 'number' || date > s.today) return problem(400, 'VALIDATION');
      if (s.deposits.some((d) => d.date === date && d.shift === shift)) return problem(409, 'CONFLICT');
      const { tickets, passes } = expectedFor(date, shift);
      const deposit: FDeposit = {
        id: `dep-${s.deposits.length + 1}`,
        date,
        shift,
        amountPaise: body.amountPaise,
        expectedAtRecordingPaise: (s.ticketsCounted ? tickets : 0) + passes,
        note: typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null,
        recordedAt: new Date(Date.now()).toISOString(),
        updatedAt: new Date(Date.now()).toISOString(),
      };
      s.deposits.push(deposit);
      return HttpResponse.json(deposit, { status: 201 });
    }
    const depM = /^\/api\/admin\/deposits\/([^/]+)$/.exec(path);
    if (depM && method === 'PUT') {
      const d = s.deposits.find((x) => x.id === depM[1]);
      if (!d) return problem(404, 'NOT_FOUND');
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (!reason || typeof body?.amountPaise !== 'number') return problem(400, 'VALIDATION');
      d.amountPaise = body.amountPaise;
      d.note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
      // As the server (contract 7.4): a correction re-snapshots the expected cash.
      const { tickets, passes } = expectedFor(d.date, d.shift);
      d.expectedAtRecordingPaise = (s.ticketsCounted ? tickets : 0) + passes;
      d.updatedAt = new Date(Date.now()).toISOString();
      return HttpResponse.json(d);
    }
    return null;
  }

  async function handle(request: Request) {
    if (s.offline) return HttpResponse.error();
    const u = new URL(request.url);
    const method = request.method;
    const path = u.pathname;
    if (s.sleepFor > 0 && (!s.sleepOn || s.sleepOn === `${method} ${path}`)) {
      s.sleepFor--;
      s.sleeps++;
      await delay('infinite');
    }
    const text = await request.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    s.calls.push({ method, path, query: u.searchParams, body });

    const key = `${method} ${path}`;
    const fault = s.failNext.get(key);
    if (fault) {
      s.failNext.delete(key);
      return problem(fault.status, fault.code);
    }

    if (method === 'GET' && path === '/api/admin/entries') {
      const date = u.searchParams.get('date') ?? '';
      const entries = s.entries.filter((e) => e.businessDate === date);
      const live = entries.filter((e) => !e.isVoided);
      return HttpResponse.json({
        date,
        entries,
        totals: {
          entryCount: live.length,
          tickets: live.reduce((n, e) => n + e.tickets, 0),
          amountPaise: live.reduce((n, e) => n + e.amountPaise, 0),
        },
      });
    }
    const entryM = /^\/api\/admin\/entries\/([^/]+)(\/void)?$/.exec(path);
    if (entryM) {
      const entry = s.entries.find((e) => e.id === entryM[1]);
      if (!entry) return problem(404, 'NOT_FOUND');
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      if (!reason) return problem(400, 'VALIDATION');
      if (entryM[2] && method === 'POST') {
        entry.isVoided = true;
        entry.voidReason = reason;
        entry.updatedAt = later(entry);
        return HttpResponse.json(entry);
      }
      if (!entryM[2] && method === 'PUT') {
        entry.updatedAt = later(entry);
        if (typeof body?.tickets === 'number') entry.tickets = body.tickets;
        if (typeof body?.amountPaise === 'number') entry.amountPaise = body.amountPaise;
        if (typeof body?.busId === 'string') {
          const bus = s.buses.find((b) => b.id === body.busId);
          if (!bus) return problem(400, 'VALIDATION');
          entry.busId = bus.id;
          entry.regNoSnapshot = bus.regNo;
          entry.busTypeSnapshot = bus.busType;
        }
        return HttpResponse.json(entry);
      }
    }
    const extra = handleV2(method, path, u, body);
    if (extra) return extra;
    if (method === 'GET' && path === '/api/admin/audit') {
      const id = u.searchParams.get('entityId');
      const rows = s.audit.filter((a) => (!id || a.entityId === id) && a.entity === (u.searchParams.get('entity') ?? a.entity));
      // Oldest first on purpose: the app must sort newest first itself.
      return HttpResponse.json([...rows].sort((a, b) => a.at.localeCompare(b.at)));
    }
    if (method === 'GET' && path === '/api/admin/rejected-items') return HttpResponse.json(s.rejected);
    if (method === 'GET' && path === '/api/admin/buses') return HttpResponse.json(s.buses);
    if (method === 'GET' && path === '/api/admin/officers') return HttpResponse.json(s.officers);
    const busM = /^\/api\/admin\/buses\/([^/]+)$/.exec(path);
    if (busM && method === 'PUT') {
      const bus = s.buses.find((b) => b.id === busM[1]);
      if (!bus) return problem(404, 'NOT_FOUND');
      if (typeof body?.regNo === 'string') bus.regNo = body.regNo;
      if (typeof body?.busType === 'number') bus.busType = body.busType;
      if (typeof body?.isActive === 'boolean') bus.isActive = body.isActive;
      return HttpResponse.json(bus);
    }
    const offM = /^\/api\/admin\/officers\/([^/]+)$/.exec(path);
    if (offM && method === 'PUT') {
      const o = s.officers.find((x) => x.id === offM[1]);
      if (!o) return problem(404, 'NOT_FOUND');
      if (typeof body?.name === 'string') o.name = body.name;
      if (typeof body?.isActive === 'boolean') o.isActive = body.isActive;
      return HttpResponse.json(o);
    }
    if (method === 'PUT' && path === '/api/admin/officer-password') {
      const pw = body?.newPassword;
      if (typeof pw !== 'string' || pw.length < 8) return problem(400, 'VALIDATION');
      return new HttpResponse(null, { status: 204 });
    }
    if (method === 'PUT' && path === '/api/admin/admin-password') {
      if (body?.currentPassword !== s.adminPassword) return problem(400, 'WRONG_PASSWORD');
      s.adminPassword = String(body?.newPassword);
      return new HttpResponse(null, { status: 204 });
    }
    return problem(404, 'NOT_FOUND');
  }

  return {
    state: s,
    handlers: [
      http.all(`${BASE}/api/admin/*`, ({ request }) => handle(request)),
      http.all(`${BASE}/api/fees`, ({ request }) => handle(request)),
      http.all(`${BASE}/api/fees/*`, ({ request }) => handle(request)),
      http.all(`${BASE}/api/vehicle-types`, ({ request }) => handle(request)),
      http.all(`${BASE}/api/vehicle-types/*`, ({ request }) => handle(request)),
    ],
    callsTo: (method: string, path: string) => s.calls.filter((c) => c.method === method && c.path === path),
  };
}

export type FakeAdminServer = ReturnType<typeof createFakeAdminServer>;
