import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { istDate } from '@/core/businessDate';
import type { BusStandDb } from '@/db/client';
import type { Entry } from '@/db/schema';
import { createEntryRepo } from '@/repos/entryRepo';
import { onSyncRunComplete } from '@/sync/syncScheduler';

export interface EntryRecord {
  /** `undefined` until read, `null` when this device has no such entry. */
  entry: Entry | null | undefined;
  /** Today in IST, read together with the entry, so the screen never compares against a stale day. */
  today: string;
  reload: () => void;
}

/** One entry by id. Read again after every sync run (its status changes) and when the page is shown again. */
export function useEntryRecord(db: BusStandDb, id: string): EntryRecord {
  const entries = useMemo(() => createEntryRepo(db), [db]);
  const [state, setState] = useState<Pick<EntryRecord, 'entry' | 'today'>>(() => ({ entry: undefined, today: istDate(new Date()) }));
  const latest = useRef(0);
  const alive = useRef(false);

  const load = useCallback(() => {
    const run = ++latest.current;
    entries
      .get(id)
      .catch((): null => null)
      .then((entry) => {
        if (!alive.current || run !== latest.current) return;
        setState({ entry, today: istDate(new Date()) });
      });
  }, [entries, id]);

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
