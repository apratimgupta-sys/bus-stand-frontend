/** One token refresh at a time per origin: every tab and the service worker ask for this lock. */
export const REFRESH_LOCK_NAME = 'busstand-refresh';
/**
 * Longest wait for another holder; after it the refresh goes on without the lock. Longer than a holder's two tries
 * (20 s each), so the two do not reach the server together.
 */
export const REFRESH_LOCK_WAIT_MS = 45_000;

interface LockManagerLike {
  request(name: string, options: { signal: AbortSignal }, callback: () => Promise<void>): Promise<void>;
}

const lockManager = (): LockManagerLike | undefined =>
  typeof navigator === 'undefined' ? undefined : ((navigator as { locks?: LockManagerLike }).locks ?? undefined);

/**
 * Runs `fn` once: under the lock as soon as it is free, or without it when there are no Web Locks,
 * they refuse, or `waitMs` runs out. Settles as `fn` does. The lock is released however `fn` ends.
 */
export function withRefreshLock(fn: () => Promise<void>, waitMs = REFRESH_LOCK_WAIT_MS): Promise<void> {
  const locks = lockManager();
  if (!locks) return fn();
  return new Promise<void>((resolve, reject) => {
    const giveUp = new AbortController();
    let started = false;
    const run = async (): Promise<void> => {
      if (started) return; // the lock came after the wait had run out: give it straight back
      started = true;
      clearTimeout(timer);
      await fn().then(resolve, reject);
    };
    const timer = setTimeout(() => {
      void run();
      giveUp.abort();
    }, waitMs);
    const ask = async () => locks.request(REFRESH_LOCK_NAME, { signal: giveUp.signal }, run);
    ask().catch(run);
  });
}
