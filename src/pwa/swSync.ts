import { REFRESH_TOKEN_KEY, ROLE_KEY, createAuthRepo } from '@/api/authRepo';
import type { BusStandDb } from '@/db/client';
import type { SessionState } from '@/state/session';
import { createSyncEngine } from '@/sync/syncEngine';
import type { SyncOutcome } from '@/sync/types';

/** The worker has no session store of its own: the stored role and refresh token say who is signed in. */
export async function sessionStateFromKv(db: BusStandDb): Promise<SessionState> {
  const [role, token] = await Promise.all([db.kv.get(ROLE_KEY), db.kv.get(REFRESH_TOKEN_KEY)]);
  if (role?.value === 'Admin') return 'admin';
  if (role?.value === 'Officer' && token?.value) return 'officer';
  return 'signedOut';
}

/**
 * Runs one sync and decides how the Background Sync event ends. Another tab holding the lock (BUSY) is
 * success, since that tab is syncing. Offline and other retries throw, so the browser fires `sync` again.
 */
export async function syncFromWorker(runOnce: () => Promise<SyncOutcome>): Promise<void> {
  const outcome = await runOnce();
  if (outcome.kind === 'offline') throw new Error('offline');
  if (outcome.kind === 'retry' && outcome.errorCode !== 'BUSY') throw new Error(`sync retry: ${outcome.errorCode ?? 'unknown'}`);
}

/** Opens the same database and auth code as the page and syncs once. The engine takes the cross-tab lock itself. */
export async function runBackgroundSync(db: BusStandDb): Promise<void> {
  try {
    const auth = createAuthRepo(db);
    await auth.restore();
    const sessionState = await sessionStateFromKv(db);
    const engine = createSyncEngine({ db, api: auth.api, deviceId: auth.deviceId, sessionState: () => sessionState });
    await syncFromWorker(() => engine.runOnce());
  } finally {
    db.close();
  }
}
