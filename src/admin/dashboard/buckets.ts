import { t } from 'i18next';
import { addDays } from '@/core/businessDate';
import { dayMonth } from '@/core/display';
import type { DashboardResponse } from './dashboardApi';

type Bucket = DashboardResponse['bucket'];

/** The last day of the bucket that starts on `start` (YYYY-MM-DD): the day itself, six days on, or the month's last day. */
export function bucketEnd(start: string, bucket: Bucket): string {
  if (bucket === 'day') return start;
  if (bucket === 'week') return addDays(start, 6);
  const [y, m] = start.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // day 0 of the next month
}

/** The days a bucket covers inside the range on screen: the first bucket may start before `from`, the last may run past `to`. */
export function bucketSpan(start: string, bucket: Bucket, range: { from: string; to: string }): { from: string; to: string } {
  const end = bucketEnd(start, bucket);
  return { from: start < range.from ? range.from : start, to: end > range.to ? range.to : end };
}

/** "10 Dec" for a day or a week's first day, "Dec 2026" for a month. A week that starts before the range is labelled by the range's first day. */
export function bucketLabel(start: string, bucket: Bucket, range?: { from: string; to: string }): string {
  if (bucket !== 'month') return dayMonth(range ? bucketSpan(start, bucket, range).from : start);
  return `${t(`date.month${Number(start.slice(5, 7))}`)} ${start.slice(0, 4)}`;
}
