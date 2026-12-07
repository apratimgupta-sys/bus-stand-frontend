import { useCallback, useEffect, useMemo, useState } from 'react';
import { useServices } from '@/app/services';
import { createAdminRepo, type AdminFailure, type AdminRepo, type AdminResult } from '@/repos/adminRepo';

/** Admin calls for the signed-in session. */
export function useAdminRepo(): AdminRepo {
  const { auth } = useServices();
  return useMemo(() => createAdminRepo(auth.api), [auth.api]);
}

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

  useEffect(() => {
    let live = true; // an answer for an older `load`, or after unmount, is dropped
    void load().then((r) => {
      if (live) setHeld({ key: load, value: r.ok ? { status: 'ready', data: r.value } : { status: 'failed', failure: r.failure } });
    });
    return () => {
      live = false;
    };
  }, [load, round]);

  const reload = useCallback(() => {
    setHeld({ key: null, value: { status: 'loading' } });
    setRound((n) => n + 1);
  }, []);
  const refresh = useCallback(() => setRound((n) => n + 1), []);
  const setData = useCallback((data: T) => setHeld({ key: load, value: { status: 'ready', data } }), [load]);

  const state: Loaded<T> = held.key === load ? held.value : { status: 'loading' };
  return { state, reload, refresh, setData };
}
