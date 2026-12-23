// @vitest-environment node
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { REQUEST_TIMEOUT_MS } from '@/api/apiClient';
import { REFRESH_LOCK_NAME, withRefreshLock } from '@/api/refreshLock';
import { queueLockManager, setNavigatorLocks } from '../helpers/fakeSyncServer';

afterEach(() => {
  vi.useRealTimers();
});

it('waits for a holder through its two tries, then goes on without the lock, once', async () => {
  vi.useFakeTimers();
  const locks = queueLockManager();
  onTestFinished(setNavigatorLocks(locks));
  let letGo!: () => void;
  const holder = withRefreshLock(() => new Promise<void>((r) => (letGo = r)));
  const second = vi.fn(async () => {});
  const waiting = withRefreshLock(second);

  await vi.advanceTimersByTimeAsync(2 * REQUEST_TIMEOUT_MS);
  expect(second).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5_000);
  await waiting;
  expect(second).toHaveBeenCalledTimes(1);

  letGo();
  await holder;
  await vi.advanceTimersByTimeAsync(0);
  expect(second).toHaveBeenCalledTimes(1);
  expect(locks.isHeld(REFRESH_LOCK_NAME)).toBe(false);
});
