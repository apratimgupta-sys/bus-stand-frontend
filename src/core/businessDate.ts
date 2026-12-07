const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** Business date for an instant: the calendar date in Asia/Kolkata (fixed +05:30), whatever the device zone. */
export function istDate(utc: Date): string {
  return new Date(utc.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Milliseconds from `utc` to the next IST midnight (the start of the next business date). */
export function msUntilNextIstMidnight(utc: Date): number {
  const ist = utc.getTime() + IST_OFFSET_MS;
  const day = 86_400_000;
  return day - (((ist % day) + day) % day);
}

/** The calendar date `days` after (or before, if negative) a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Day of week of a YYYY-MM-DD date, 0 = Sunday. */
export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
