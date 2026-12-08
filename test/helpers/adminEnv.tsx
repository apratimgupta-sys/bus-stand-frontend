import { vi } from 'vitest';
import { createApiClient } from '@/api/apiClient';
import { BASE, createFakeAdminServer, type FakeAdminServer } from './fakeAdminServer';
import { counterEnv, fakeAuth, renderApp } from './counterEnv';
import { seedFees, seedTypes, VT } from './feeFixtures';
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

export const PASS = {
  p1: '0193a000-0000-7000-8000-0000000000d1',
  p2: '0193a000-0000-7000-8000-0000000000d2',
  p3: '0193a000-0000-7000-8000-0000000000d3',
  veh1: '0193a000-0000-7000-8000-0000000000e1',
  veh2: '0193a000-0000-7000-8000-0000000000e2',
  veh3: '0193a000-0000-7000-8000-0000000000e3',
  vehOld: '0193a000-0000-7000-8000-0000000000e4',
};

/** The fee list and a day of passes: p1 morning car (fee ok), p2 evening bus (fee differs), p3 evening tempo (voided). */
export function seedV2(server: FakeAdminServer): void {
  const s = server.state;
  s.types.push(...seedTypes);
  s.fees.push(...seedFees);
  s.vehicles.push(
    { id: PASS.veh1, regNo: 'JH01CC1111', vehicleTypeId: VT.car, isActive: true },
    { id: PASS.veh2, regNo: 'JH02BB2222', vehicleTypeId: VT.busInter, isActive: true },
    { id: PASS.veh3, regNo: 'JH03TT3333', vehicleTypeId: VT.tempo, isActive: true },
    { id: PASS.vehOld, regNo: 'JH04GG4444', vehicleTypeId: VT.goods, isActive: false }, // no pass at all, deactivated
  );
  const base = { officerId: IDS.offA, officerNameSnapshot: 'Rakesh Kumar', businessDate: TODAY, isVoided: false, voidReason: null };
  s.passes.push(
    { ...base, id: PASS.p1, vehicleId: PASS.veh1, regNoSnapshot: 'JH01CC1111', vehicleTypeId: VT.car, vehicleTypeNameSnapshot: 'Car', feePaise: 5000, feeDiffers: false, shift: 'morning', deviceCreatedAt: '2026-12-03T03:00:00Z', updatedAt: '2026-12-03T03:00:05.123456+00:00' },
    { ...base, id: PASS.p2, vehicleId: PASS.veh2, regNoSnapshot: 'JH02BB2222', vehicleTypeId: VT.busInter, vehicleTypeNameSnapshot: 'Bus (interstate)', feePaise: 12000, feeDiffers: true, shift: 'evening', deviceCreatedAt: '2026-12-03T09:00:00Z', updatedAt: '2026-12-03T09:00:05.654321+00:00' },
    { ...base, id: PASS.p3, vehicleId: PASS.veh3, regNoSnapshot: 'JH03TT3333', vehicleTypeId: VT.tempo, vehicleTypeNameSnapshot: 'Tempo', feePaise: 2000, feeDiffers: false, shift: 'evening', deviceCreatedAt: '2026-12-03T09:30:00Z', updatedAt: '2026-12-03T09:30:05.000001+00:00', isVoided: true, voidReason: 'Wrong vehicle' },
  );
}

export function newAdminServer(): FakeAdminServer {
  const server = createFakeAdminServer();
  seedServer(server);
  seedV2(server);
  return server;
}

/** The real routes at `path`, signed in as the counter officer on duty (Rakesh Kumar), talking to the fake server. */
export async function renderOfficer(path: string) {
  const db = openTestDb();
  const env = await counterEnv(db);
  const api = createApiClient(
    { getAccessToken: async () => 'o', getRefreshToken: async () => 'r', onTokens: async () => {}, onExpired: () => {} },
    { baseUrl: BASE },
  );
  const view = renderApp(path, { session: 'officer', auth: fakeAuth({ api }), db });
  return { ...view, env };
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
