import { addDays } from '@/core/businessDate';

export type RangePreset = 'today' | 'yesterday' | '7d' | '30d' | 'thisMonth' | 'lastMonth';

export const PRESETS: readonly RangePreset[] = ['today', 'yesterday', '7d', '30d', 'thisMonth', 'lastMonth'];
export const DEFAULT_PRESET: RangePreset = '7d';

/** The earliest date the dashboard (and the API) accepts. */
export const MIN_DATE = '2020-01-01';
/** The longest span, both ends included. */
export const MAX_DAYS = 366;

export interface DateRange {
  from: string;
  to: string;
}

const firstOfMonth = (date: string) => `${date.slice(0, 7)}-01`;

/** The IST business-date range of a preset, ending today (`todayIst`, YYYY-MM-DD) unless it names a past day or month. */
export function presetRange(preset: RangePreset, todayIst: string): DateRange {
  switch (preset) {
    case 'today':
      return { from: todayIst, to: todayIst };
    case 'yesterday': {
      const y = addDays(todayIst, -1);
      return { from: y, to: y };
    }
    case '7d':
      return { from: addDays(todayIst, -6), to: todayIst };
    case '30d':
      return { from: addDays(todayIst, -29), to: todayIst };
    case 'thisMonth':
      return { from: firstOfMonth(todayIst), to: todayIst };
    case 'lastMonth': {
      const last = addDays(firstOfMonth(todayIst), -1);
      return { from: firstOfMonth(last), to: last };
    }
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in YYYY-MM-DD form (2026-02-30 is not). */
export function isIsoDate(value: string): boolean {
  return DATE.test(value) && addDays(value, 0) === value;
}

/**
 * Checks a custom range; null when it is fine, else the copy key (under `admin.dashboard.range`) to show:
 * from <= to <= today, from >= 2020-01-01, at most 366 days.
 */
export function validateCustom(from: string, to: string, todayIst: string): string | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return 'admin.dashboard.range.incomplete';
  if (from > to) return 'admin.dashboard.range.fromAfterTo';
  if (to > todayIst) return 'admin.dashboard.range.toInFuture';
  if (from < MIN_DATE) return 'admin.dashboard.range.tooEarly';
  if (addDays(from, MAX_DAYS - 1) < to) return 'admin.dashboard.range.tooLong';
  return null;
}
