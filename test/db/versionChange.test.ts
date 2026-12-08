import Dexie from 'dexie';
import { describe, expect, it, vi } from 'vitest';
import { openDb } from '@/db/client';

describe('database versionchange', () => {
  it('a tab on the old version closes its connection and reloads when another tab upgrades the database', async () => {
    const name = `vc-${Date.now()}`;
    const onStale = vi.fn();
    const old = openDb(name, onStale);
    await old.open();
    expect(old.isOpen()).toBe(true);

    // another tab runs newer code: the same database at a higher version
    const newer = new Dexie(name);
    newer.version(3).stores({ buses: 'id, &regKey', officers: 'id, &nameKey', entries: 'id, businessDate, busId, syncState', outbox: 'id, &seq, kind', kv: 'key', vehicleTypes: 'id', feeHistory: 'id, vehicleTypeId', vehicles: 'id, &regKey', passes: 'id, businessDate, vehicleId, syncState', extra: 'id' });
    await newer.open();

    expect(onStale).toHaveBeenCalledTimes(1);
    expect(old.isOpen()).toBe(false);
    // the stale tab can no longer write: no auto-reopen at the old version
    await expect(old.entries.put({ id: 'x' } as never)).rejects.toThrow();
    newer.close();
    await newer.delete();
  });

  it('a deleted database closes the connection but does not reload', async () => {
    const onStale = vi.fn();
    const old = openDb(`vc-del-${Date.now()}`, onStale);
    await old.open();
    const other = new Dexie(old.name);
    await other.delete();
    expect(old.isOpen()).toBe(false);
    expect(onStale).not.toHaveBeenCalled();
  });

  it('the default is a page reload', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    const name = `vc-default-${Date.now()}`;
    const old = openDb(name);
    await old.open();
    const newer = new Dexie(name);
    newer.version(3).stores({ kv: 'key' });
    await newer.open();
    expect(reload).toHaveBeenCalledTimes(1);
    newer.close();
    await newer.delete();
    vi.unstubAllGlobals();
  });

  it('in a service worker (no location.reload) it closes the connection and does not throw', async () => {
    vi.stubGlobal('location', {}); // a WorkerLocation has no reload
    const name = `vc-sw-${Date.now()}`;
    const old = openDb(name);
    await old.open();
    const newer = new Dexie(name);
    newer.version(3).stores({ kv: 'key' });
    await expect(newer.open()).resolves.toBeDefined();
    expect(old.isOpen()).toBe(false);
    newer.close();
    await newer.delete();
    vi.unstubAllGlobals();
  });
});
