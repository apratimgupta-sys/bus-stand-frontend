import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useServices } from '@/app/services';
import { createAdminRepo, type AdminFailure, type AdminRepo, type AdminResult } from '@/repos/adminRepo';

/** Admin calls for the signed-in session. */
export function useAdminRepo(): AdminRepo {
  const { auth } = useServices();
  return useMemo(() => createAdminRepo(auth.api), [auth.api]);
}

/** A load that timed out while online (a sleeping server) is tried again by itself, this many times in all. */
export const LOAD_ATTEMPTS = 3;
const LOAD_RETRY_MS = 1_000;

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; failure: AdminFailure };

/**
 * Loads once per `load` function (pass a stable one, from useCallback).
 * `reload` shows the loading state again; `refresh` loads again and keeps the old data on screen meanwhile.
 */
export function useAdminLoad<T>(load: () => Promise<AdminResult<T>>): {
  state: Loaded<T>;
  reload: () => void;
  refresh: () => void;
  setData: (data: T) => void;
} {
  const [held, setHeld] = useState<{ key: unknown; value: Loaded<T> }>({ key: null, value: { status: 'loading' } });
  const [round, setRound] = useState(0);
  const timeouts = useRef(0); // consecutive 'starting' answers; any other answer or a manual retry starts over

  useEffect(() => {
    let live = true; // an answer for an older `load`, or after unmount, is dropped
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load().then((r) => {
      if (!live) return;
      setHeld({ key: load, value: r.ok ? { status: 'ready', data: r.value } : { status: 'failed', failure: r.failure } });
      if (!r.ok && r.failure === 'starting' && ++timeouts.current < LOAD_ATTEMPTS) {
        timer = setTimeout(() => setRound((n) => n + 1), LOAD_RETRY_MS);
      } else {
        timeouts.current = 0;
      }
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [load, round]);

  const reload = useCallback(() => {
    timeouts.current = 0;
    setHeld({ key: null, value: { status: 'loading' } });
    setRound((n) => n + 1);
  }, []);
  const refresh = useCallback(() => {
    timeouts.current = 0;
    setRound((n) => n + 1);
  }, []);
  const setData = useCallback((data: T) => setHeld({ key: load, value: { status: 'ready', data } }), [load]);

  const state: Loaded<T> = held.key === load ? held.value : { status: 'loading' };
  return { state, reload, refresh, setData };
}
