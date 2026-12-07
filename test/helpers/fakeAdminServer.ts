import { delay, http, HttpResponse } from 'msw';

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
    calls: [] as Call[],
    /** Answer the next request on this "METHOD /path" with a problem instead. */
    failNext: new Map<string, { status: number; code: string }>(),
  };

  /** A write a minute after the server first stored the entry. */
  const later = (e: FEntry) => new Date(Date.parse(e.serverReceivedAt) + 60_000).toISOString();
  const problem = (status: number, code: string) => HttpResponse.json({ status, code, detail: code }, { status });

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
    return problem(404, 'NOT_FOUND');
  }

  return {
    state: s,
    handlers: [http.all(`${BASE}/api/admin/*`, ({ request }) => handle(request))],
    callsTo: (method: string, path: string) => s.calls.filter((c) => c.method === method && c.path === path),
  };
}

export type FakeAdminServer = ReturnType<typeof createFakeAdminServer>;
