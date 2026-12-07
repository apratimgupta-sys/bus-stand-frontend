import { create } from 'zustand';

export type PersistenceResult = 'granted' | 'denied' | 'unsupported';

/** Asks the browser to keep this site's storage (the outbox) when space runs low. Never throws. */
export async function requestPersistence(): Promise<PersistenceResult> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage || typeof storage.persist !== 'function') return 'unsupported';
  try {
    return (await storage.persist()) ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

interface PersistenceStore {
  /** `unknown` until the one request after the first sign-in has been answered. */
  status: PersistenceResult | 'unknown';
}

/** The answer, for the Today screen's warning when the browser refuses. */
export const usePersistenceStore = create<PersistenceStore>(() => ({ status: 'unknown' }));

let asked = false;

/** Asks once per page load; later calls do nothing. */
export async function requestPersistenceOnce(): Promise<void> {
  if (asked) return;
  asked = true;
  usePersistenceStore.setState({ status: await requestPersistence() });
}
