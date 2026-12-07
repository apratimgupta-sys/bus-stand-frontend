import type { BrowserContext, Page, Request, Route } from '@playwright/test';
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
}

/** Lower-case letters and digits only: the registration key of the backend contract. */
const regKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * In-memory stand-in for the backend, following backend/docs/sync-contract.md (login/refresh/logout, push
 * results by id, pull with serverTime) and the admin endpoints of AdminController (day entries, edit, void,
 * audit). One instance per test; state is plain data the specs can read.
 */
export function createMockApi() {
  const businessDate = istDate();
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
    /** Every push body received, in order. */
    pushes: [] as PushBody[],
    pulls: 0,
    logins: [] as string[],
  };
  let auditId = 1;

  /** Entry ids in push create items, counted over all pushes: each id must be seen once. */
  const pushedCreateIds = (): string[] =>
    state.pushes.flatMap((p) => p.entries.filter((e) => e.op === 'create').map((e) => e.id));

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
      at: new Date().toISOString(),
    });
  }

  /** Puts an entry on the server directly (what an earlier counter push would have left). */
  function seedEntry(over: Partial<Entry> = {}): Entry {
    const now = new Date().toISOString();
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
      deviceCreatedAt: now,
      isVoided: false,
      voidReason: null,
      clockSuspect: false,
      serverReceivedAt: now,
      updatedAt: now,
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
        const now = new Date().toISOString();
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
          serverReceivedAt: now,
          updatedAt: now,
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
      cur.updatedAt = new Date().toISOString();
      state.appliedOps.add(opId);
      results.push({ id, status: 'accepted' });
    }
    return results;
  }

  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, accept',
    'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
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
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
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
      if (body?.password !== 'pw-test') return problem(route, 401, 'UNAUTHORIZED');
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
      return json(route, 200, { results: processPush(push) });
    }
    if (method === 'GET' && path === '/api/sync/pull') {
      if (role !== 'Officer') return problem(route, 403, 'FORBIDDEN');
      state.pulls++;
      const yesterday = istDate(new Date(Date.now() - 86_400_000));
      return json(route, 200, {
        serverTime: new Date().toISOString(),
        businessDate: state.businessDate,
        buses: [...state.buses.values()],
        officers: [...state.officers.values()].filter((o) => o.isActive).map(({ id, name }) => ({ id, name })),
        entries: [...state.entries.values()].filter((e) => e.businessDate === state.businessDate || e.businessDate === yesterday),
      });
    }

    if (path.startsWith('/api/admin/')) {
      if (role !== 'Admin') return problem(route, 403, 'FORBIDDEN');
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
          e.updatedAt = new Date().toISOString();
          audit(e, 'AdminVoid', 'Admin', old, { isVoided: true }, reason);
          return json(route, 200, e);
        }
        if (!m[2] && method === 'PUT') {
          if (typeof body?.tickets === 'number') e.tickets = body.tickets;
          if (typeof body?.amountPaise === 'number') e.amountPaise = body.amountPaise;
          e.updatedAt = new Date().toISOString();
          audit(e, 'AdminUpdate', 'Admin', old, { regNoSnapshot: e.regNoSnapshot, tickets: e.tickets, amountPaise: e.amountPaise }, reason);
          return json(route, 200, e);
        }
      }
      if (method === 'GET' && path === '/api/admin/audit') {
        const id = u.searchParams.get('entityId');
        return json(route, 200, state.audit.filter((a) => !id || a.entityId === id));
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

  return { state, install, seedEntry, pushedCreateIds };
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
