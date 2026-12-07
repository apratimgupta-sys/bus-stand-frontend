import { vi } from 'vitest';
import { createApiClient } from '@/api/apiClient';
import { BASE, createFakeAdminServer, type FakeAdminServer } from './fakeAdminServer';
import { fakeAuth, renderApp } from './counterEnv';
import { openTestDb } from './testDb';

export const TODAY = '2026-12-03';
export const NOW = '2026-12-03T08:30:00Z'; // 14:00 IST, Thursday
export const IDS = {
  e1: '0193a000-0000-7000-8000-000000000001',
  e2: '0193a000-0000-7000-8000-000000000002',
  e3: '0193a000-0000-7000-8000-000000000003',
  busInter: '0193a000-0000-7000-8000-0000000000b1',
  busIntra: '0193a000-0000-7000-8000-0000000000b2',
  busOld: '0193a000-0000-7000-8000-0000000000b3',
  offA: '0193a000-0000-7000-8000-0000000000c1',
  offB: '0193a000-0000-7000-8000-0000000000c2',
};

/** One day of data: two live entries (one clock-suspect) and one voided. */
export function seedServer(server: FakeAdminServer): void {
  const s = server.state;
  s.buses.push(
    { id: IDS.busInter, regNo: 'JH01AB1234', busType: 2, isActive: true },
    { id: IDS.busIntra, regNo: 'JH05C7781', busType: 1, isActive: true },
    { id: IDS.busOld, regNo: 'JH09ZZ0001', busType: 1, isActive: false },
  );
  s.officers.push({ id: IDS.offA, name: 'Rakesh Kumar', isActive: true }, { id: IDS.offB, name: 'Sunita Devi', isActive: false });
  const base = { officerId: IDS.offA, businessDate: TODAY, voidReason: null, isVoided: false, clockSuspect: false };
  const stored = (deviceCreatedAt: string, editedAfterMs = 0) => ({
    deviceCreatedAt,
    serverReceivedAt: deviceCreatedAt,
    updatedAt: new Date(Date.parse(deviceCreatedAt) + editedAfterMs).toISOString(),
  });
  s.entries.push(
    { ...base, id: IDS.e1, busId: IDS.busInter, regNoSnapshot: 'JH01AB1234', busTypeSnapshot: 2, officerNameSnapshot: 'Rakesh Kumar', tickets: 42, amountPaise: 1260000, ...stored('2026-12-03T08:35:00Z', 600_000) },
    { ...base, id: IDS.e2, busId: IDS.busIntra, regNoSnapshot: 'JH05C7781', busTypeSnapshot: 1, officerNameSnapshot: 'Sunita Devi', tickets: 18, amountPaise: 270000, ...stored('2026-12-03T08:22:00Z'), isVoided: true, voidReason: 'Entered twice' },
    { ...base, id: IDS.e3, busId: IDS.busIntra, regNoSnapshot: 'JH05C7781', busTypeSnapshot: 1, officerNameSnapshot: 'Rakesh Kumar', tickets: 10, amountPaise: 100000, ...stored('2026-12-03T07:00:00Z', 1000), clockSuspect: true },
  );
}

export function newAdminServer(): FakeAdminServer {
  const server = createFakeAdminServer();
  seedServer(server);
  return server;
}

/** The real routes at `path`, signed in as admin, with an API client that talks to the fake server. */
export function renderAdmin(path: string, opts: { timeoutMs?: number } = {}) {
  const db = openTestDb();
  const api = createApiClient(
    { getAccessToken: async () => 'a', getRefreshToken: async () => 'r', onTokens: async () => {}, onExpired: () => {} },
    { baseUrl: BASE, timeoutMs: opts.timeoutMs },
  );
  const auth = fakeAuth({ api });
  return renderApp(path, { session: 'admin', auth, db });
}

/** `window.innerWidth` and a matchMedia that answers min-width queries from it. */
export function setViewport(width: number): void {
  window.innerWidth = width;
  window.matchMedia = ((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
}

/** Goes offline or online the way the browser does: the property and the event. */
export function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

export const useAdminClock = () => vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
