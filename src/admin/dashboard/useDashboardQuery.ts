import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useServices } from '@/app/services';
import { istDate } from '@/core/businessDate';
import type { AdminFailure } from '@/repos/adminRepo';
import { LOAD_ATTEMPTS } from '@/state/useAdmin';
import { createDashboardApi, type DashboardFilter, type DashboardResponse, type DashboardShift } from './dashboardApi';
import { DEFAULT_PRESET, PRESETS, presetRange, validateCustom, type RangePreset } from './ranges';

export type DashboardState = 'loading' | 'ready' | 'empty' | 'error' | 'offline';

export const LOAD_RETRY_MS = 1_000;

const isPreset = (v: string | null): v is RangePreset => v !== null && (PRESETS as readonly string[]).includes(v);

/** The filter a URL means. A missing, unknown or invalid range falls back to the default preset. */
export function filterFromParams(params: URLSearchParams, todayIst: string): DashboardFilter {
  const range = params.get('range');
  const from = params.get('from');
  const to = params.get('to');
  let when: Pick<DashboardFilter, 'range' | 'from' | 'to'>;
  if (isPreset(range)) when = { range, ...presetRange(range, todayIst) };
  else if (from && to && validateCustom(from, to, todayIst) === null) when = { range: 'custom', from, to };
  else when = { range: DEFAULT_PRESET, ...presetRange(DEFAULT_PRESET, todayIst) };
  const shift = params.get('shift');
  return {
    ...when,
    types: params.getAll('type').filter(Boolean),
    shift: shift === 'morning' || shift === 'evening' ? (shift as DashboardShift) : null,
    officers: params.getAll('officer').filter(Boolean),
  };
}

/** Writes a filter over `base` (other params are kept). The default preset is written too, so a link is explicit. */
export function paramsFromFilter(f: DashboardFilter, base: URLSearchParams = new URLSearchParams()): URLSearchParams {
  const p = new URLSearchParams(base);
  for (const k of ['range', 'from', 'to', 'type', 'shift', 'officer']) p.delete(k);
  if (f.range === 'custom') {
    p.set('from', f.from);
    p.set('to', f.to);
  } else {
    p.set('range', f.range);
  }
  for (const t of f.types) p.append('type', t);
  if (f.shift) p.set('shift', f.shift);
  for (const o of f.officers) p.append('officer', o);
  return p;
}

/** The range has nothing to show: no passes, voids, issues, tickets, expected cash or deposits. */
export function isEmpty(d: DashboardResponse): boolean {
  return (
    Object.values(d.kpis).every((v) => v === 0) &&
    d.issues.length === 0 &&
    d.deposits.every((x) => x.expectedPaise === 0 && !x.depositedPaise)
  );
}

/**
 * The dashboard's filter (kept in the URL: Back, reload and shared links keep it) and the summary it selects.
 * `setFilter` takes the parts to change; a `range` that is a preset replaces from/to by the preset's dates,
 * `range: 'custom'` needs `from` and `to`. An answer for an older filter is dropped.
 */
export function useDashboardQuery() {
  const [params, setParams] = useSearchParams();
  const { api } = useServices().auth;
  const dash = useMemo(() => createDashboardApi(api), [api]);
  const todayIst = istDate(new Date());
  const paramsKey = params.toString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- params content is what matters; paramsKey stands for it
  const filter = useMemo(() => filterFromParams(params, todayIst), [paramsKey, todayIst]);
  const key = JSON.stringify(filter);

  const setFilter = useCallback(
    (patch: Partial<DashboardFilter>) => {
      setParams(
        (prev) => {
          const today = istDate(new Date());
          const cur = filterFromParams(prev, today);
          const next = { ...cur, ...patch };
          if (patch.range && patch.range !== 'custom') Object.assign(next, presetRange(patch.range, today));
          return paramsFromFilter(next, prev);
        },
        { replace: false },
      );
    },
    [setParams],
  );

  const [held, setHeld] = useState<{ key: string; data: DashboardResponse | null; failure: AdminFailure | null }>({ key: '', data: null, failure: null });
  const [round, setRound] = useState(0);
  const attempts = useRef(0);
  const attemptsFor = useRef('');

  useEffect(() => {
    if (attemptsFor.current !== key) {
      attemptsFor.current = key; // a new filter gets all its tries
      attempts.current = 0;
    }
    let live = true; // an answer for an older filter, or after unmount, is dropped
    let timer: ReturnType<typeof setTimeout> | undefined;
    void dash.summary(filter).then((r) => {
      if (!live) return;
      if (r.ok) {
        attempts.current = 0;
        setHeld({ key, data: r.value, failure: null });
        return;
      }
      if (r.failure === 'starting' && ++attempts.current < LOAD_ATTEMPTS) {
        timer = setTimeout(() => setRound((n) => n + 1), LOAD_RETRY_MS); // a sleeping server: try again by itself
        return;
      }
      attempts.current = 0;
      setHeld({ key, data: null, failure: r.failure });
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `filter` is derived from `key`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dash, key, round]);

  const retry = useCallback(() => {
    attempts.current = 0;
    setHeld({ key: '', data: null, failure: null });
    setRound((n) => n + 1);
  }, []);

  const current = held.key === key;
  const data = current ? held.data : null;
  const failure = current ? held.failure : null;
  let state: DashboardState;
  if (data) state = isEmpty(data) ? 'empty' : 'ready';
  else if (failure === 'offline') state = 'offline';
  else if (failure) state = 'error';
  else state = 'loading';

  return { filter, setFilter, data, state, /** Why `state` is 'error' ('starting' = the server is waking up). */ failure, retry, todayIst };
}
