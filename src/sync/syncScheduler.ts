import { create } from 'zustand';
import type { AuthRepo } from '@/api/authRepo';
import type { BusStandDb } from '@/db/client';
import { CLOCK_SKEW_LIMIT_MS, SERVER_CLOCK_OFFSET_KEY } from '@/db/kvKeys';
import { BACKGROUND_SYNC_TAG } from './backgroundTag';
import { createSyncEngine, type SyncEngine } from './syncEngine';
import type { SyncOutcome } from './types';

// ---------------------------------------------------------------------------------------------
// Status shown to the officer

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncStatus {
  state: SyncState;
  /** Outbox items waiting to be sent. */
  pendingCount: number;
  /** When the last complete sync (push and pull) finished. */
  lastSyncAt?: string;
  /** Why the last run failed (see SyncOutcome.errorCode). */
  errorCode?: string;
  /** The last run was blocked (400/403/other 4xx, or an admin session): nothing uploads until a save or a start. */
  blocked?: boolean;
  /** Server clock minus device clock, measured at the last pull (kv); undefined before the first pull. */
  clockOffsetMs?: number;
  /** The device clock is more than 5 minutes off the server's, either way. */
  clockWarning: boolean;
}

const runListeners = new Set<() => void>();

/** Calls `fn` after every sync run, whatever its outcome. Returns the unsubscribe function. */
export function onSyncRunComplete(fn: () => void): () => void {
  runListeners.add(fn);
  return () => {
    runListeners.delete(fn);
  };
}

export const useSyncStatus = create<SyncStatus>(() => ({ state: 'idle', pendingCount: 0, clockWarning: false }));

// ---------------------------------------------------------------------------------------------
// Timing

/** A save is synced this long after the last save, so a burst of saves goes in one push. */
export const NUDGE_DELAY_MS = 3_000;
/** While the page is visible and the last run went through, sync this often (picks up admin changes). */
export const INTERVAL_MS = 60_000;
const BACKOFF_FIRST_MS = 5_000;
const BACKOFF_MAX_MS = 300_000;
/** Background Sync tag; the service worker runs the engine on its `sync` event. */
export { BACKGROUND_SYNC_TAG };

/** Wait before the next try after `failures` failed runs in a row: 5 s, 10 s, 20 s ... at most 300 s. */
export function backoffDelayMs(failures: number): number {
  return Math.min(BACKOFF_FIRST_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);
}

export type Trigger = 'start' | 'nudge' | 'reconnect' | 'interval' | 'backoff' | 'background';

/** Triggers that do not run after a blocked (400/403/admin) or stopped (session) outcome. */
const AUTOMATIC: readonly Trigger[] = ['reconnect', 'interval', 'backoff', 'background'];

export interface SyncScheduler {
  /** App start: runs now and wires the online/offline listeners, the interval and background sync. */
  start(): void;
  stop(): void;
  /** After a local save: refreshes the pending count and syncs 3 s after the last nudge. */
  nudge(): void;
  runNow(trigger: Trigger): Promise<SyncOutcome | undefined>;
  /** Resolves once no run is in flight. */
  idle(): Promise<void>;
}

/** Asks the browser to wake the service worker for a sync when it is next online. Never throws. */
export async function registerBackgroundSync(): Promise<void> {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !navigator.serviceWorker) return;
    if (typeof (globalThis as { SyncManager?: unknown }).SyncManager === 'undefined') return;
    const registration = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register(tag: string): Promise<void> };
    };
    await registration.sync?.register(BACKGROUND_SYNC_TAG);
  } catch {
    // unsupported or refused: the foreground triggers still work
  }
}

function statusFor(o: SyncOutcome): Pick<SyncStatus, 'state' | 'errorCode' | 'blocked'> {
  switch (o.kind) {
    case 'done':
      return { state: 'idle', errorCode: undefined, blocked: false };
    case 'offline':
      return { state: 'offline', errorCode: undefined, blocked: false };
    case 'retry':
      if (o.errorCode === 'BUSY') return { state: 'syncing', errorCode: undefined, blocked: false }; // someone else is syncing
      if (o.errorCode === 'NETWORK') return { state: 'offline', errorCode: 'NETWORK', blocked: false };
      // No answer in time while the browser is online: the server is waking up, not the connection gone.
      // That is an upload problem (the back-off keeps retrying), not "Offline".
      if (o.errorCode === 'TIMEOUT' && typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { state: 'offline', errorCode: 'NETWORK', blocked: false };
      }
      return { state: 'error', errorCode: o.errorCode, blocked: false };
    default:
      return { state: 'error', errorCode: o.errorCode, blocked: o.kind === 'blocked' };
  }
}

const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

export function createSyncScheduler(deps: { engine: SyncEngine; db: BusStandDb; now?: () => Date }): SyncScheduler {
  const { engine, db } = deps;
  const now = deps.now ?? (() => new Date());
  let started = false;
  /** A 400/403, an admin or a dead session: only start or a nudge may run again. */
  let held = false;
  /** The last run ended offline: the `online` event brings it back, not the interval. */
  let offline = false;
  let failures = 0;
  let current: Promise<SyncOutcome> | null = null;
  let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  let backoffTimer: ReturnType<typeof setTimeout> | undefined;
  let intervalTimer: ReturnType<typeof setInterval> | undefined;

  async function refreshPending(): Promise<void> {
    try {
      useSyncStatus.setState({ pendingCount: await db.outbox.count() });
    } catch {
      // the count is cosmetic
    }
  }

  async function refreshClock(): Promise<void> {
    try {
      const raw = (await db.kv.get(SERVER_CLOCK_OFFSET_KEY))?.value;
      const offset = raw === undefined ? NaN : Number(raw);
      useSyncStatus.setState(
        Number.isFinite(offset)
          ? { clockOffsetMs: offset, clockWarning: Math.abs(offset) > CLOCK_SKEW_LIMIT_MS }
          : { clockOffsetMs: undefined, clockWarning: false },
      );
    } catch {
      // cosmetic too
    }
  }

  const onOnline = () => {
    void runNow('reconnect');
  };
  const onOffline = () => {
    if (!current) useSyncStatus.setState({ state: 'offline' });
  };

  function clearTimers() {
    clearTimeout(nudgeTimer);
    clearTimeout(backoffTimer);
    clearInterval(intervalTimer);
    nudgeTimer = backoffTimer = intervalTimer = undefined;
  }

  function scheduleNudge() {
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => {
      nudgeTimer = undefined;
      void runNow('nudge');
    }, NUDGE_DELAY_MS);
  }

  function scheduleBackoff(ms: number) {
    clearTimeout(backoffTimer);
    backoffTimer = setTimeout(() => {
      backoffTimer = undefined;
      void runNow('backoff');
    }, ms);
  }

  async function settle(o: SyncOutcome) {
    useSyncStatus.setState({
      ...statusFor(o),
      ...(o.kind === 'done' ? { lastSyncAt: now().toISOString() } : {}),
    });
    await Promise.all([refreshPending(), refreshClock()]);
    for (const fn of [...runListeners]) {
      try {
        fn();
      } catch {
        // a listener must not break the scheduler
      }
    }
    offline = o.kind === 'offline';
    if (o.kind !== 'done' && useSyncStatus.getState().pendingCount > 0) void registerBackgroundSync();
    if (!started) return;
    switch (o.kind) {
      case 'done':
        failures = 0;
        // Items saved during the pull wait for the next run.
        if (useSyncStatus.getState().pendingCount > 0) scheduleNudge();
        break;
      case 'retry':
        if (o.errorCode === 'BUSY') {
          // Another tab or the service worker is syncing: look again shortly, not a failure of ours.
          scheduleBackoff(BACKOFF_FIRST_MS);
          break;
        }
        failures++;
        scheduleBackoff(backoffDelayMs(failures));
        break;
      case 'offline':
        break; // the `online` event brings it back
      case 'blocked':
      case 'stopped':
        held = true;
        failures = 0;
        break;
    }
  }

  function runNow(trigger: Trigger): Promise<SyncOutcome | undefined> {
    if (current) return current; // join the run in flight
    if (held && AUTOMATIC.includes(trigger)) return Promise.resolve(undefined);
    held = false;
    clearTimeout(backoffTimer);
    backoffTimer = undefined;
    useSyncStatus.setState({ state: 'syncing' });
    const run = engine
      .runOnce()
      .catch((): SyncOutcome => ({ kind: 'retry', errorCode: 'LOCAL', pushed: 0, merged: 0, rejected: 0, pulled: 0 }))
      .then(async (o) => {
        await settle(o);
        return o;
      })
      .finally(() => {
        current = null;
      });
    current = run;
    return run;
  }

  function onInterval() {
    // Only after a run that went through: back-off, offline and held states have their own way back.
    if (!isVisible() || current || held || offline || backoffTimer !== undefined) return;
    void runNow('interval');
  }

  return {
    start() {
      if (started) return;
      started = true;
      held = false;
      offline = false;
      failures = 0;
      if (typeof window !== 'undefined') {
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
      }
      intervalTimer = setInterval(onInterval, INTERVAL_MS);
      void registerBackgroundSync();
      void refreshPending();
      void refreshClock();
      void runNow('start');
    },

    stop() {
      started = false;
      clearTimers();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
    },

    nudge() {
      void refreshPending();
      if (!started) return;
      held = false;
      scheduleNudge();
    },

    runNow,

    async idle() {
      while (current) await current;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The app's scheduler

let active: SyncScheduler | null = null;
let shared: { db: BusStandDb; engine: SyncEngine } | null = null;

/** One engine per database, so every start in this tab shares one single-flight. */
function engineFor(db: BusStandDb, auth: AuthRepo): SyncEngine {
  if (shared?.db !== db) shared = { db, engine: createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId }) };
  return shared.engine;
}

/** The scheduler of the running app, used by screens (nudge) and by the app shell (start/stop). */
export const syncScheduler = {
  /** Starts syncing for the signed-in officer. Calling it again while started does nothing. */
  start(deps: { db: BusStandDb; auth: AuthRepo }) {
    if (active) return;
    active = createSyncScheduler({ engine: engineFor(deps.db, deps.auth), db: deps.db });
    active.start();
  },
  stop() {
    active?.stop();
    active = null;
  },
  nudge() {
    active?.nudge();
  },
  runNow(trigger: Trigger): Promise<SyncOutcome | undefined> {
    return active?.runNow(trigger) ?? Promise.resolve(undefined);
  },
  idle(): Promise<void> {
    return active?.idle() ?? Promise.resolve();
  },
};

/** Test helper: forgets the app's sync state between tests. */
export function resetSyncForTests(): void {
  syncScheduler.stop();
  shared = null;
}
