import { describe, expect, it, vi } from 'vitest';
import { REFRESH_TOKEN_KEY, ROLE_KEY } from '@/api/authRepo';
import { sessionStateFromKv, syncFromWorker } from '@/pwa/swSync';
import { openTestDb } from '../helpers/testDb';

describe('service worker sync', () => {
  it('derives the session state from kv', async () => {
    const db = openTestDb();
    expect(await sessionStateFromKv(db)).toBe('signedOut');
    await db.kv.put({ key: ROLE_KEY, value: 'Officer' });
    expect(await sessionStateFromKv(db)).toBe('signedOut'); // no refresh token
    await db.kv.put({ key: REFRESH_TOKEN_KEY, value: 'r' });
    expect(await sessionStateFromKv(db)).toBe('officer');
    await db.kv.put({ key: ROLE_KEY, value: 'Admin' });
    expect(await sessionStateFromKv(db)).toBe('admin');
  });

  const outcome = (o: object) => ({ pushed: 0, merged: 0, rejected: 0, pulled: 0, ...o });

  it('treats retry/BUSY as success', async () => {
    const runOnce = vi.fn().mockResolvedValue(outcome({ kind: 'retry', errorCode: 'BUSY' }));
    await expect(syncFromWorker(runOnce)).resolves.toBeUndefined();
  });

  it('rejects on other retries and offline so the browser tries again', async () => {
    await expect(syncFromWorker(vi.fn().mockResolvedValue(outcome({ kind: 'retry', errorCode: 'NETWORK' })))).rejects.toThrow();
    await expect(syncFromWorker(vi.fn().mockResolvedValue(outcome({ kind: 'offline' })))).rejects.toThrow();
  });

  it('resolves on done, blocked and stopped', async () => {
    for (const kind of ['done', 'blocked', 'stopped']) {
      await expect(syncFromWorker(vi.fn().mockResolvedValue(outcome({ kind, errorCode: 'X' })))).resolves.toBeUndefined();
    }
  });
});
