import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYNC_LEASE_KEY } from '@/db/kvKeys';
import { LEASE_MS, SYNC_LOCK_NAME, withSyncLock } from '@/sync/lock';
import { fakeLockManager, setNavigatorLocks } from '../helpers/fakeSyncServer';
import { openTestDb } from '../helpers/testDb';

const restores: (() => void)[] = [];
afterEach(() => {
  for (const r of restores.splice(0)) r();
  vi.useRealTimers();
});

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => {
    open = r;
  });
  return { p, open };
}

describe('withSyncLock with Web Locks', () => {
  it('asks for the busstand-sync lock without waiting, and returns busy while another holder has it', async () => {
    const locks = fakeLockManager();
    const request = vi.spyOn(locks, 'request');
    restores.push(setNavigatorLocks(locks));
    const g = gate();
    const second = vi.fn(async () => 'second');

    const first = withSyncLock(async () => {
      await g.p;
      return 'first';
    });
    expect(await withSyncLock(second)).toBe('busy');
    expect(second).not.toHaveBeenCalled();
    g.open();
    expect(await first).toBe('first');
    expect(request).toHaveBeenCalledWith(SYNC_LOCK_NAME, { ifAvailable: true }, expect.any(Function));
    expect(SYNC_LOCK_NAME).toBe('busstand-sync');

    expect(await withSyncLock(second)).toBe('second');
  });

  it('releases the lock when the work throws', async () => {
    const locks = fakeLockManager();
    restores.push(setNavigatorLocks(locks));
    await expect(withSyncLock(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(locks.held.size).toBe(0);
    expect(await withSyncLock(async () => 1)).toBe(1);
  });
});

describe('withSyncLock without Web Locks', () => {
  const leaseOf = async (db: ReturnType<typeof openTestDb>) => {
    const row = await db.kv.get(SYNC_LEASE_KEY);
    return row ? (JSON.parse(row.value) as { owner: string; expiresAt: number }) : undefined;
  };

  it('lock falls back to kv lease when navigator.locks is undefined', async () => {
    restores.push(setNavigatorLocks(undefined));
    expect(navigator.locks).toBeUndefined();
    const db = openTestDb();
    const g = gate();
    let leaseDuringRun: { owner: string; expiresAt: number } | undefined;

    const first = withSyncLock(
      async () => {
        leaseDuringRun = await leaseOf(db);
        await g.p;
        return 'first';
      },
      { db },
    );
    await vi.waitFor(() => expect(leaseDuringRun).toBeDefined());
    expect(leaseDuringRun!.expiresAt).toBeGreaterThan(Date.now());
    expect(leaseDuringRun!.expiresAt).toBeLessThanOrEqual(Date.now() + LEASE_MS);

    const other = vi.fn(async () => 'other');
    expect(await withSyncLock(other, { db })).toBe('busy');
    expect(other).not.toHaveBeenCalled();

    g.open();
    expect(await first).toBe('first');
    expect(await db.kv.get(SYNC_LEASE_KEY)).toBeUndefined(); // released
    expect(await withSyncLock(other, { db })).toBe('other');
  });

  it('a lease is 30 s long; an expired one is taken over, a live one is not', async () => {
    restores.push(setNavigatorLocks(undefined));
    expect(LEASE_MS).toBe(30_000);
    const db = openTestDb();
    let t = 1_000_000;
    const now = () => t;
    await db.kv.put({ key: SYNC_LEASE_KEY, value: JSON.stringify({ owner: 'crashed-tab', expiresAt: t + 1 }) });

    expect(await withSyncLock(async () => 'x', { db, now })).toBe('busy');
    t += 1; // exactly at expiry: gone
    expect(await withSyncLock(async () => 'x', { db, now })).toBe('x');
    expect(await db.kv.get(SYNC_LEASE_KEY)).toBeUndefined();
  });

  it('a lease that cannot be read is treated as expired', async () => {
    restores.push(setNavigatorLocks(undefined));
    const db = openTestDb();
    await db.kv.put({ key: SYNC_LEASE_KEY, value: 'garbage' });
    expect(await withSyncLock(async () => 'x', { db })).toBe('x');
  });

  it('releases the lease when the work throws', async () => {
    restores.push(setNavigatorLocks(undefined));
    const db = openTestDb();
    await expect(withSyncLock(async () => Promise.reject(new Error('boom')), { db })).rejects.toThrow('boom');
    expect(await db.kv.get(SYNC_LEASE_KEY)).toBeUndefined();
  });

  it('keeps renewing the lease during a long run', async () => {
    restores.push(setNavigatorLocks(undefined));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: new Date('2026-12-03T04:30:00Z') });
    const db = openTestDb();
    const g = gate();
    let started = false;
    const run = withSyncLock(
      async () => {
        started = true;
        await g.p;
        return 'done';
      },
      { db },
    );
    await vi.waitFor(() => expect(started).toBe(true));

    await vi.advanceTimersByTimeAsync(45_000); // past the first lease's expiry
    await vi.waitFor(async () => expect((await leaseOf(db))!.expiresAt).toBeGreaterThan(Date.now()));
    expect(await withSyncLock(async () => 'other', { db })).toBe('busy');

    g.open();
    expect(await run).toBe('done');
    expect(await db.kv.get(SYNC_LEASE_KEY)).toBeUndefined();
  });

  it('does not release a lease that another holder took over', async () => {
    restores.push(setNavigatorLocks(undefined));
    const db = openTestDb();
    const result = await withSyncLock(
      async () => {
        // the lease expired meanwhile and another tab took it
        await db.kv.put({ key: SYNC_LEASE_KEY, value: JSON.stringify({ owner: 'other-tab', expiresAt: Date.now() + 30_000 }) });
        return 'mine';
      },
      { db },
    );
    expect(result).toBe('mine');
    expect((await leaseOf(db))?.owner).toBe('other-tab');
  });
});
