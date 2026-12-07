import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { istDate, msUntilNextIstMidnight } from '@/core/businessDate';
import type { BusStandDb } from '@/db/client';
import { createEntryRepo, type DayView } from '@/repos/entryRepo';
import { onSyncRunComplete } from '@/sync/syncScheduler';

export interface DayState {
  /** Business date shown (IST). */
  date: string;
  /** Null until the first read of that date. */
  view: DayView | null;
}

/**
 * Today's entries and totals. Reloads after every sync run and when the page is shown again, and moves
 * to the new day at IST midnight without a reload.
 */
export function useDay(db: BusStandDb): DayState {
  const entries = useMemo(() => createEntryRepo(db), [db]);
  const [state, setState] = useState<DayState>(() => ({ date: istDate(new Date()), view: null }));
  const latest = useRef(0);
  const alive = useRef(false);

  const load = useCallback(async () => {
    const run = ++latest.current;
    const date = istDate(new Date());
    let view: DayView | null = null;
    try {
      view = await entries.getDay(date);
    } catch {
      // keep the old list; the date still moves on
    }
    if (!alive.current || run !== latest.current) return;
    setState((s) => (view ? { date, view } : s.date === date ? s : { date, view: null }));
  }, [entries]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false; // answers that arrive after unmount are dropped
    };
  }, [load]);

  useEffect(() => onSyncRunComplete(() => void load()), [load]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // Left open overnight: show the new day, then wait for the next midnight.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(() => {
        void load();
        schedule();
      }, msUntilNextIstMidnight(new Date()) + 1_000);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [load]);

  return state;
}
