import { msUntilNextIstMidnight } from './businessDate';

/** Duty shift, as on the wire (sync contract 7.1). */
export type Shift = 'morning' | 'evening';

export const SHIFTS: readonly Shift[] = ['morning', 'evening'];

const DAY_MS = 86_400_000;
const EVENING_START_MS = 13 * 3_600_000;

/**
 * The shift of an instant by its IST time of day: morning before 13:00 IST, evening from 13:00
 * (12:59:59 is morning, 13:00:00 evening). Pass the instant the business date comes from.
 */
export function shiftOf(utc: Date): Shift {
  const istTimeOfDay = DAY_MS - msUntilNextIstMidnight(utc);
  return istTimeOfDay < EVENING_START_MS ? 'morning' : 'evening';
}

export const isShift = (v: unknown): v is Shift => v === 'morning' || v === 'evening';
