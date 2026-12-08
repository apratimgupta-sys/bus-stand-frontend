import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { istDate, msUntilNextIstMidnight } from '@/core/businessDate';
import type { BusStandDb } from '@/db/client';
import { createFeeRepo } from '@/repos/feeRepo';
import { createPassRepo, type PassDayView } from '@/repos/passRepo';
import { onSyncRunComplete } from '@/sync/syncScheduler';

export interface PassDayState {
  /** Business date shown (IST). */
  date: string;
  /** Null until the first read of that date. */
  view: PassDayView | null;
  /** Whether this device has the fee list: `undefined` until read. */
  hasFees: boolean | undefined;
}

/** Today's passes and totals, kept like `useDay`: reloads after every sync run and when shown again, moves on at IST midnight. */
export function usePassDay(db: BusStandDb): PassDayState {
  const passes = useMemo(() => createPassRepo(db), [db]);
  const fees = useMemo(() => createFeeRepo(db), [db]);
  const [state, setState] = useState<PassDayState>(() => ({ date: istDate(new Date()), view: null, hasFees: undefined }));
  const latest = useRef(0);
  const alive = useRef(false);

  const load = useCallback(async () => {
    const run = ++latest.current;
    const date = istDate(new Date());
    let view: PassDayView | null = null;
    let hasFees: boolean | undefined;
    try {
      view = await passes.getDay(date);
    } catch {
      // keep the old list; the date still moves on
    }
    try {
      hasFees = await fees.hasFees();
    } catch {
      hasFees = undefined;
    }
    if (!alive.current || run !== latest.current) return;
    setState((s) => ({ date, view: view ?? (s.date === date ? s.view : null), hasFees: hasFees ?? s.hasFees }));
  }, [passes, fees]);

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
