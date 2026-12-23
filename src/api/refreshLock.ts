/** One token refresh at a time per origin: every tab and the service worker ask for this lock. */
export const REFRESH_LOCK_NAME = 'busstand-refresh';
/**
 * Longest wait for another holder; after it the refresh goes on without the lock. Shorter than the request timeout
 * (20 s), so it does not end just as a holder sends its lost request again.
 */
export const REFRESH_LOCK_WAIT_MS = 15_000;

interface LockManagerLike {
  request(name: string, options: { signal: AbortSignal }, callback: () => Promise<void>): Promise<void>;
}

const lockManager = (): LockManagerLike | undefined =>
  typeof navigator === 'undefined' ? undefined : ((navigator as { locks?: LockManagerLike }).locks ?? undefined);

export const hasRefreshLock = (): boolean => lockManager() !== undefined;

/**
 * Runs `fn` once: under the lock as soon as it is free, or without it (`locked` false) when there are no Web Locks,
 * they refuse, or `waitMs` runs out. Settles as `fn` does. The lock is released however `fn` ends.
 */
export function withRefreshLock(fn: (locked: boolean) => Promise<void>, waitMs = REFRESH_LOCK_WAIT_MS): Promise<void> {
  const locks = lockManager();
  if (!locks) return fn(false);
  return new Promise<void>((resolve, reject) => {
    const giveUp = new AbortController();
    let started = false;
    const run = async (locked: boolean): Promise<void> => {
      if (started) return; // the lock came after the wait had run out: give it straight back
      started = true;
      clearTimeout(timer);
      await fn(locked).then(resolve, reject);
    };
    const timer = setTimeout(() => {
      void run(false);
      giveUp.abort();
    }, waitMs);
    const ask = async () => locks.request(REFRESH_LOCK_NAME, { signal: giveUp.signal }, () => run(true));
    ask().catch(() => run(false));
  });
}

/** How old a handed-over access token may be: a tab that was frozen in between asks the server instead. */
const HANDOVER_MAX_AGE_MS = 60_000;
/** The message can arrive just after the lock does. */
const HANDOVER_WAIT_MS = 500;
const HANDOVER_CHANNEL = 'busstand-refresh';

interface Renewed {
  refreshToken: string;
  accessToken: string;
}

export interface Handover {
  /** Tells whoever is waiting for the lock which access token belongs to the refresh token just stored. */
  give(renewed: Renewed): void;
  /** The access token that came with this refresh token, or null if nobody has handed it over. */
  take(refreshToken: string): Promise<string | null>;
  close(): void;
}

/**
 * Passes a fresh access token from the tab that refreshed to the ones waiting to. It is never stored, so without this
 * each of them would need a refresh of its own. Same origin only, and only while a refresh runs or waits.
 */
export function openHandover(): Handover {
  if (typeof BroadcastChannel === 'undefined') return { give() {}, take: async () => null, close() {} };
  const channel = new BroadcastChannel(HANDOVER_CHANNEL);
  let latest: (Renewed & { at: number }) | undefined;
  let arrived = () => {};
  channel.onmessage = (e: MessageEvent<Renewed>) => {
    latest = { ...e.data, at: Date.now() };
    arrived();
  };
  const matching = (refreshToken: string) =>
    latest?.refreshToken === refreshToken && Date.now() - latest.at < HANDOVER_MAX_AGE_MS ? latest.accessToken : null;
  return {
    give: (renewed) => channel.postMessage(renewed),
    async take(refreshToken) {
      if (matching(refreshToken) === null) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, HANDOVER_WAIT_MS);
          arrived = () => {
            if (matching(refreshToken) === null) return;
            clearTimeout(timer);
            resolve();
          };
        });
      }
      return matching(refreshToken);
    },
    close: () => channel.close(),
  };
}
