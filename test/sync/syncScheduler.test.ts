import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthRepo } from '@/api/authRepo';
import { BusType } from '@/core/busType';
import { SERVER_CLOCK_OFFSET_KEY } from '@/db/kvKeys';
import { createBusRepo } from '@/repos/busRepo';
import { createEntryRepo } from '@/repos/entryRepo';
import { createOfficerRepo } from '@/repos/officerRepo';
import { useSessionStore } from '@/state/session';
import { createOutbox } from '@/sync/outbox';
import { createSyncEngine, type SyncEngine } from '@/sync/syncEngine';
import {
  backoffDelayMs,
  createSyncScheduler,
  INTERVAL_MS,
  registerBackgroundSync,
  resetSyncForTests,
  syncScheduler,
  useSyncStatus,
  type SyncScheduler,
} from '@/sync/syncScheduler';
import type { SyncOutcome } from '@/sync/types';
import { BASE, createFakeSyncServer, fakeLockManager, setNavigatorLocks } from '../helpers/fakeSyncServer';
import { openTestDb } from '../helpers/testDb';

const msw = setupServer();
beforeAll(() => msw.listen({ onUnhandledRequest: 'error' }));
afterAll(() => msw.close());

const NOW = '2026-12-03T04:30:00Z';
const TODAY = '2026-12-03';

let db: ReturnType<typeof openTestDb>;
let schedulers: SyncScheduler[] = [];
const restores: (() => void)[] = [];
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date(NOW) });
  db = openTestDb();
  useSyncStatus.setState({ state: 'idle', pendingCount: 0, clockWarning: false }, true);
  useSessionStore.setState({ state: 'officer', ready: true });
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
afterEach(() => {
  for (const s of schedulers) s.stop();
  schedulers = [];
  resetSyncForTests();
  for (const r of restores.splice(0)) r();
  msw.resetHandlers();
  vi.useRealTimers();
  delete (document as unknown as { visibilityState?: string }).visibilityState;
});

const outcome = (o: Partial<SyncOutcome> = {}): SyncOutcome => ({
  kind: 'done',
  pushed: 0,
  merged: 0,
  rejected: 0,
  pulled: 0,
  ...o,
});

/** An engine that answers from a script (then `done`), counting runs. */
function scriptedEngine(script: Partial<SyncOutcome>[] = []) {
  const runOnce = vi.fn(async () => outcome(script.shift()));
  return { runOnce } satisfies SyncEngine;
}

function deferredEngine() {
  let release!: (o: SyncOutcome) => void;
  const runOnce = vi.fn(
    () =>
      new Promise<SyncOutcome>((r) => {
        release = r;
      }),
  );
  return { engine: { runOnce } satisfies SyncEngine, release: (o: Partial<SyncOutcome> = {}) => release(outcome(o)) };
}

function startWith(engine: SyncEngine) {
  const s = createSyncScheduler({ engine, db });
  schedulers.push(s);
  s.start();
  return s;
}

const fire = (type: 'online' | 'offline') => window.dispatchEvent(new Event(type));

const advance = async (ms: number, s: SyncScheduler) => {
  await vi.advanceTimersByTimeAsync(ms);
  await s.idle();
};

/** Lets IndexedDB and msw work run (setImmediate is not faked). */
const tick = () => new Promise<void>((r) => setImmediate(r));

async function realSetup() {
  const fake = createFakeSyncServer({ businessDate: TODAY });
  msw.use(...fake.handlers);
  const auth = createAuthRepo(db, { baseUrl: BASE });
  await auth.login('counter', 'right');
  const off = await createOfficerRepo(db).add('Rakesh Kumar');
  const bus = await createBusRepo(db).add('JH01AB1234', BusType.Interstate);
  const entries = createEntryRepo(db);
  await entries.create({ busId: bus.id, officerId: off.id, tickets: 1, amountPaise: 100 });
  return { fake, auth, off, bus, entries };
}

describe('syncScheduler', () => {
  it('network_error_keeps_outbox_and_backs_off_5_10_20_up_to_300_seconds', async () => {
    const { fake, auth, off, bus, entries } = await realSetup();
    const engine = createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId, isOnline: async () => true });
    const times: number[] = [];
    fake.state.onPush = () => {
      times.push(Date.now());
    };
    fake.state.pushFaults = Array<'network'>(9).fill('network');

    const s = startWith(engine);
    await s.idle();
    const expected = [5, 10, 20, 40, 80, 160, 300, 300];
    for (const sec of expected) {
      const before = times.length;
      await advance(sec * 1000 - 1, s);
      expect(times).toHaveLength(before); // not a millisecond early (and no interval run during back-off)
      await advance(1, s);
      expect(times).toHaveLength(before + 1);
    }
    expect(times.slice(1).map((t, i) => t - times[i]!)).toEqual(expected.map((x) => x * 1000));
    const rows = await db.outbox.toArray();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.attempts === 9 && r.lastError === 'NETWORK')).toBe(true);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'offline', errorCode: 'NETWORK', pendingCount: 3 });

    // The server is back: the next back-off run drains the outbox.
    await advance(300_000, s);
    expect(await db.outbox.toArray()).toEqual([]);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'idle', pendingCount: 0, lastSyncAt: new Date().toISOString() });

    // A success resets the back-off: the next failure waits 5 s again.
    await entries.create({ busId: bus.id, officerId: off.id, tickets: 2, amountPaise: 200 });
    fake.state.pushFaults = ['network'];
    s.nudge();
    await advance(3_000, s);
    const failedAt = times.length;
    await advance(5_000, s);
    expect(times).toHaveLength(failedAt + 1);
    expect(await db.outbox.toArray()).toEqual([]);
  });

  it('backs off 5 s doubling to 300 s', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map(backoffDelayMs)).toEqual([
      5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000, 300_000,
    ]);
  });

  it('runs at start, and nudges are debounced to one run 3 s after the last', async () => {
    const engine = scriptedEngine();
    const s = startWith(engine);
    await s.idle();
    expect(engine.runOnce).toHaveBeenCalledTimes(1);

    s.nudge();
    await advance(2_000, s);
    s.nudge();
    await advance(2_999, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(1);
    await advance(1, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
  });

  it('nudge shows the new pending count at once', async () => {
    const s = startWith(scriptedEngine());
    await s.idle();
    const outbox = createOutbox(db);
    await outbox.enqueue('bus', { id: 'b1' });
    await outbox.enqueue('bus', { id: 'b2' });
    s.nudge();
    for (let i = 0; i < 50 && useSyncStatus.getState().pendingCount !== 2; i++) await tick();
    expect(useSyncStatus.getState().pendingCount).toBe(2);
  });

  it('shows syncing during a run, then idle with the time and the pending count', async () => {
    const { engine, release } = deferredEngine();
    const s = startWith(engine);
    expect(useSyncStatus.getState().state).toBe('syncing');
    release();
    await s.idle();
    expect(useSyncStatus.getState()).toEqual({
      state: 'idle',
      pendingCount: 0,
      errorCode: undefined,
      blocked: false,
      lastSyncAt: NOW.replace('Z', '.000Z'),
      clockOffsetMs: undefined,
      clockWarning: false,
    });
  });

  it('triggers during a run join it', async () => {
    const { engine, release } = deferredEngine();
    const s = startWith(engine);
    const second = s.runNow('reconnect');
    release();
    await second;
    expect(engine.runOnce).toHaveBeenCalledTimes(1);
  });

  it('a_400_is_not_retried_automatically_until_a_nudge', async () => {
    const engine = scriptedEngine([{ kind: 'blocked', errorCode: 'VALIDATION' }]);
    const s = startWith(engine);
    await s.idle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'error', errorCode: 'VALIDATION', blocked: true });

    await advance(600_000, s); // no back-off and no interval runs
    fire('offline');
    fire('online');
    await s.runNow('background');
    await s.runNow('interval');
    await s.idle();
    expect(engine.runOnce).toHaveBeenCalledTimes(1);

    s.nudge();
    await advance(3_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'idle', errorCode: undefined, blocked: false });
  });

  it.each(['HTTP_404', 'HTTP_415', 'METHOD_NOT_ALLOWED', 'FORBIDDEN'])('a blocked %s outcome is shown as blocked', async (code) => {
    const s = startWith(scriptedEngine([{ kind: 'blocked', errorCode: code }]));
    await s.idle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'error', errorCode: code, blocked: true });
  });

  it('a_429_or_503_backs_off_and_recovers', async () => {
    const engine = scriptedEngine([
      { kind: 'retry', errorCode: 'RATE_LIMITED' },
      { kind: 'retry', errorCode: 'RETRY' },
    ]);
    const s = startWith(engine);
    await s.idle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'error', errorCode: 'RATE_LIMITED', blocked: false });
    await advance(5_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'error', errorCode: 'RETRY' });
    await advance(10_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(3);
    expect(useSyncStatus.getState().state).toBe('idle');
    visibility = 'hidden'; // no interval runs: nothing else retries
    await advance(600_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(3);
  });

  it('runs when the connection comes back', async () => {
    const engine = scriptedEngine([{ kind: 'offline' }]);
    const s = startWith(engine);
    await s.idle();
    expect(useSyncStatus.getState().state).toBe('offline');
    fire('offline');
    await advance(600_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(1); // offline is not retried on a timer, not even the interval
    fire('online');
    await s.idle();
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
    expect(useSyncStatus.getState().state).toBe('idle');
  });

  it('going offline shows offline at once when no run is in flight', async () => {
    const s = startWith(scriptedEngine());
    await s.idle();
    fire('offline');
    expect(useSyncStatus.getState().state).toBe('offline');
  });

  it('an expired session stops automatic runs', async () => {
    const engine = scriptedEngine([{ kind: 'stopped', errorCode: 'EXPIRED' }]);
    const s = startWith(engine);
    await s.idle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'error', errorCode: 'EXPIRED' });
    await advance(600_000, s);
    fire('offline');
    fire('online');
    await s.idle();
    expect(engine.runOnce).toHaveBeenCalledTimes(1);
  });

  it('items saved during a run are synced 3 s after it', async () => {
    const outbox = createOutbox(db);
    const engine = { runOnce: vi.fn(async () => outcome()) };
    engine.runOnce.mockImplementationOnce(async () => {
      await outbox.enqueue('bus', { id: 'late' });
      return outcome();
    });
    const s = startWith(engine);
    await s.idle();
    expect(useSyncStatus.getState().pendingCount).toBe(1);
    await advance(3_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
  });

  describe('a timeout while the browser is online (a sleeping server)', () => {
    afterEach(() => {
      delete (navigator as unknown as { onLine?: boolean }).onLine;
    });
    const setOnLine = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });

    it('shows the upload problem, not Offline, and keeps backing off 5, 10 s', async () => {
      setOnLine(true);
      const engine = scriptedEngine([
        { kind: 'retry', errorCode: 'TIMEOUT' },
        { kind: 'retry', errorCode: 'TIMEOUT' },
        { kind: 'done' },
      ]);
      const s = startWith(engine);
      await s.idle();
      expect(useSyncStatus.getState()).toMatchObject({ state: 'error', errorCode: 'TIMEOUT', blocked: false });
      await advance(5_000, s);
      expect(engine.runOnce).toHaveBeenCalledTimes(2);
      expect(useSyncStatus.getState().state).toBe('error');
      await advance(9_999, s);
      expect(engine.runOnce).toHaveBeenCalledTimes(2);
      await advance(1, s);
      expect(engine.runOnce).toHaveBeenCalledTimes(3);
      expect(useSyncStatus.getState().state).toBe('idle');
    });

    it('a timeout while the browser reports offline stays Offline', async () => {
      setOnLine(false);
      const s = startWith(scriptedEngine([{ kind: 'retry', errorCode: 'TIMEOUT' }]));
      await s.idle();
      expect(useSyncStatus.getState().state).toBe('offline');
    });
  });

  it('stop clears timers and the connection listeners', async () => {
    const engine = scriptedEngine([{ kind: 'retry', errorCode: 'NETWORK' }]);
    const s = startWith(engine);
    await s.idle();
    s.nudge();
    s.stop();
    await advance(600_000, s);
    fire('offline');
    fire('online');
    await s.idle();
    expect(engine.runOnce).toHaveBeenCalledTimes(1);
  });

  it('runs every 60 s while the page is visible, and not while it is hidden', async () => {
    expect(INTERVAL_MS).toBe(60_000);
    const engine = scriptedEngine();
    const s = startWith(engine);
    await s.idle();
    await advance(59_999, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(1);
    await advance(1, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
    visibility = 'hidden';
    await advance(180_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
    visibility = 'visible';
    await advance(60_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(3);
  });

  it('another tab or the service worker holding the lock: shown as syncing, retried in 5 s without growing the back-off', async () => {
    const engine = scriptedEngine([
      { kind: 'retry', errorCode: 'BUSY' },
      { kind: 'retry', errorCode: 'BUSY' },
      { kind: 'retry', errorCode: 'BUSY' },
    ]);
    const s = startWith(engine);
    await s.idle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'syncing', errorCode: undefined, blocked: false });
    await advance(5_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(2);
    await advance(5_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(3);
    await advance(5_000, s);
    expect(engine.runOnce).toHaveBeenCalledTimes(4);
    expect(useSyncStatus.getState().state).toBe('idle');
  });

  it('clock offset recorded from pull serverTime, and more than 5 min sets clockWarning', async () => {
    const { fake, auth } = await realSetup();
    const engine = createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId, isOnline: async () => true });
    const s = startWith(engine);
    let skewMs = 10 * 60_000; // the server is 10 minutes ahead
    fake.state.serverTime = () => new Date(Date.now() + skewMs).toISOString();
    await s.runNow('nudge');
    expect(useSyncStatus.getState()).toMatchObject({ clockOffsetMs: 600_000, clockWarning: true });

    skewMs = 5 * 60_000; // exactly 5 minutes is fine
    await s.runNow('nudge');
    expect(useSyncStatus.getState()).toMatchObject({ clockOffsetMs: 300_000, clockWarning: false });

    skewMs = -(5 * 60_000 + 1); // behind counts too
    await s.runNow('nudge');
    expect(useSyncStatus.getState()).toMatchObject({ clockOffsetMs: -300_001, clockWarning: true });
    expect((await db.kv.get(SERVER_CLOCK_OFFSET_KEY))?.value).toBe('-300001');
  });

  it('shows the stored clock offset from the last pull before any run', async () => {
    await db.kv.put({ key: SERVER_CLOCK_OFFSET_KEY, value: '-400000' });
    const s = startWith(scriptedEngine([{ kind: 'offline' }]));
    await s.idle();
    expect(useSyncStatus.getState()).toMatchObject({ clockOffsetMs: -400_000, clockWarning: true });
  });

  it('two schedulers in one origin never push concurrently', async () => {
    const locks = fakeLockManager();
    restores.push(setNavigatorLocks(locks));
    const { fake, auth, off, bus, entries } = await realSetup();
    for (let i = 0; i < 4; i++) await entries.create({ busId: bus.id, officerId: off.id, tickets: i, amountPaise: 100 });
    const outboxSize = await db.outbox.count();
    let inFlight = 0;
    let maxInFlight = 0;
    let open!: () => void;
    const slow = new Promise<void>((r) => {
      open = r;
    });
    fake.state.onPush = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await slow;
      inFlight--;
    };
    const engineA = createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId, isOnline: async () => true });
    const engineB = createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId, isOnline: async () => true });

    const a = startWith(engineA);
    const b = startWith(engineB);
    for (let i = 0; i < 1_000 && fake.state.pushes.length === 0; i++) await tick();
    expect(fake.state.pushes).toHaveLength(1);
    await b.idle(); // B found the lock taken
    a.nudge();
    b.nudge();
    await advance(3_000, b); // both nudge runs: A joins its own run, B is busy again
    open();
    await a.idle();
    await advance(5_000, b); // B's retry: the outbox is empty now, so it only pulls
    await a.idle();

    expect(maxInFlight).toBe(1);
    const sent = fake.state.pushes.reduce((n, p) => n + p.officers.length + p.buses.length + p.entries.length, 0);
    expect(sent).toBe(outboxSize);
    expect(await db.outbox.count()).toBe(0);
    expect(fake.state.pulls).toBeGreaterThanOrEqual(2);
    expect(locks.held.size).toBe(0);
  });
});

describe('background sync registration', () => {
  function installServiceWorker(register: (tag: string) => Promise<void>) {
    const before = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ sync: { register } }) },
    });
    vi.stubGlobal('SyncManager', function SyncManager() {});
    restores.push(() => {
      vi.unstubAllGlobals();
      if (before) Object.defineProperty(navigator, 'serviceWorker', before);
      else delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    });
  }

  it('registers the busstand-sync tag when Background Sync is supported', async () => {
    const register = vi.fn(async () => {});
    installServiceWorker(register);
    await registerBackgroundSync();
    expect(register).toHaveBeenCalledWith('busstand-sync');
  });

  it('does nothing without a service worker or SyncManager, and never throws', async () => {
    await expect(registerBackgroundSync()).resolves.toBeUndefined();
    installServiceWorker(() => Promise.reject(new Error('denied')));
    await expect(registerBackgroundSync()).resolves.toBeUndefined();
  });

  it('start asks for background sync, and so does a run that leaves items behind', async () => {
    const register = vi.fn(async () => {});
    installServiceWorker(register);
    await createOutbox(db).enqueue('bus', { id: 'b1' });
    const s = startWith(scriptedEngine([{ kind: 'retry', errorCode: 'NETWORK' }]));
    await s.idle();
    for (let i = 0; i < 20; i++) await tick();
    expect(register.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the app scheduler', () => {
  it('start runs once with an engine on the given database, nudge and stop pass through', async () => {
    const { fake, auth } = await realSetup();
    syncScheduler.start({ db, auth });
    syncScheduler.start({ db, auth }); // a second start does nothing
    await syncScheduler.idle();
    expect(fake.state.pushes).toHaveLength(1);
    expect(fake.state.pulls).toBe(1);
    expect(await db.outbox.count()).toBe(0);

    syncScheduler.nudge();
    await vi.advanceTimersByTimeAsync(3_000);
    await syncScheduler.idle();
    expect(fake.state.pulls).toBe(2);

    syncScheduler.stop();
    expect(await syncScheduler.runNow('interval')).toBeUndefined();
  });
});
