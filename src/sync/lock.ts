import { newId } from '@/core/ids';
import { openDb, type BusStandDb } from '@/db/client';
import { SYNC_LEASE_KEY } from '@/db/kvKeys';
import { runTx } from '@/db/runTx';

/** One sync at a time per origin: every tab and the service worker ask for this lock. */
export const SYNC_LOCK_NAME = 'busstand-sync';
/** Lifetime of the kv lease used when Web Locks are missing; renewed while the holder still runs. */
export const LEASE_MS = 30_000;
const RENEW_MS = 10_000;

export type Busy = 'busy';
/** Runs `fn` while holding the sync lock, or returns 'busy' at once when someone else holds it. */
export type SyncLock = <T>(fn: () => Promise<T>) => Promise<T | Busy>;

interface LockManagerLike {
  request<T>(name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown) => Promise<T> | T): Promise<T>;
}

export interface SyncLockOptions {
  /** Database holding the fallback lease. Default: the app database. */
  db?: BusStandDb;
  /** Clock for the lease, in ms. */
  now?: () => number;
}

let appDb: BusStandDb | undefined;

function lockManager(): LockManagerLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as { locks?: LockManagerLike }).locks ?? undefined;
}

/**
 * Runs `fn` under the origin-wide sync lock: `navigator.locks.request('busstand-sync', { ifAvailable: true })`,
 * so a second tab (or the service worker) never pushes while another is pushing; it gets 'busy' instead of
 * waiting. Without Web Locks, a lease row in kv (`syncLease`, 30 s, renewed every 10 s while `fn` runs)
 * does the same job. The lock or lease is released however `fn` ends; its error is rethrown.
 */
export async function withSyncLock<T>(fn: () => Promise<T>, opts: SyncLockOptions = {}): Promise<T | Busy> {
  const locks = lockManager();
  if (locks) {
    // The browser releases the lock when the callback's promise settles, rejected included.
    return locks.request<T | Busy>(SYNC_LOCK_NAME, { ifAvailable: true }, (lock) => (lock ? fn() : 'busy'));
  }
  const db = opts.db ?? (appDb ??= openDb());
  return withLease(db, opts.now ?? Date.now, fn);
}

interface Lease {
  owner: string;
  expiresAt: number;
}

function readLease(value: string | undefined): Lease | undefined {
  if (value === undefined) return undefined;
  try {
    const l = JSON.parse(value) as Partial<Lease> | null;
    if (l && typeof l.owner === 'string' && typeof l.expiresAt === 'number') return { owner: l.owner, expiresAt: l.expiresAt };
  } catch {
    // unreadable: treated as expired
  }
  return undefined;
}

/** Compare-and-set in one transaction: take (or extend) the lease if it is free, expired or already ours. */
function claim(db: BusStandDb, owner: string, now: () => number): Promise<boolean> {
  return runTx(db, [db.kv], async () => {
    const current = readLease((await db.kv.get(SYNC_LEASE_KEY))?.value);
    const t = now();
    if (current && current.owner !== owner && current.expiresAt > t) return false;
    await db.kv.put({ key: SYNC_LEASE_KEY, value: JSON.stringify({ owner, expiresAt: t + LEASE_MS }) });
    return true;
  });
}

/** Deletes the lease only if it is still ours (it may have expired and been taken over). */
function release(db: BusStandDb, owner: string): Promise<void> {
  return runTx(db, [db.kv], async () => {
    const current = readLease((await db.kv.get(SYNC_LEASE_KEY))?.value);
    if (current?.owner === owner) await db.kv.delete(SYNC_LEASE_KEY);
  });
}

/** Renews only a lease we still hold; never takes over someone else's. */
function renew(db: BusStandDb, owner: string, now: () => number): Promise<void> {
  return runTx(db, [db.kv], async () => {
    const current = readLease((await db.kv.get(SYNC_LEASE_KEY))?.value);
    if (current?.owner !== owner) return;
    await db.kv.put({ key: SYNC_LEASE_KEY, value: JSON.stringify({ owner, expiresAt: now() + LEASE_MS }) });
  });
}

async function withLease<T>(db: BusStandDb, now: () => number, fn: () => Promise<T>): Promise<T | Busy> {
  const owner = newId();
  if (!(await claim(db, owner, now))) return 'busy';
  const timer = setInterval(() => {
    renew(db, owner, now).catch(() => {
      // a missed renewal only shortens the lease
    });
  }, RENEW_MS);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
    await release(db, owner).catch(() => {
      // left behind, the lease expires on its own after LEASE_MS
    });
  }
}
