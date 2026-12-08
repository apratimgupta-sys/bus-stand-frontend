import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { istDate } from '@/core/businessDate';
import type { BusStandDb } from '@/db/client';
import type { Pass } from '@/db/schema';
import { createPassRepo } from '@/repos/passRepo';
import { onSyncRunComplete } from '@/sync/syncScheduler';

export interface PassRecord {
  /** `undefined` until read, `null` when this device has no such pass. */
  pass: Pass | null | undefined;
  /** Today in IST, read together with the pass, so the screen never compares against a stale day. */
  today: string;
  reload: () => void;
}

/** One pass by id. Read again after every sync run (its status changes) and when the page is shown again. */
export function usePassRecord(db: BusStandDb, id: string): PassRecord {
  const passes = useMemo(() => createPassRepo(db), [db]);
  const [state, setState] = useState<Pick<PassRecord, 'pass' | 'today'>>(() => ({ pass: undefined, today: istDate(new Date()) }));
  const latest = useRef(0);
  const alive = useRef(false);

  const load = useCallback(() => {
    const run = ++latest.current;
    passes
      .get(id)
      .catch((): null => null)
      .then((pass) => {
        if (!alive.current || run !== latest.current) return;
        setState({ pass, today: istDate(new Date()) });
      });
  }, [passes, id]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  useEffect(() => onSyncRunComplete(load), [load]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  return { ...state, reload: load };
}
