import { groupIndian } from '@/core/money';

/** Real minus sign (U+2212), as the design system writes negatives: −₹1,250, −8%. */
const MINUS = '−';
const RUPEE = '₹';

const UNITS: [number, string][] = [
  [1_000, 'K'],
  [1_00_000, 'L'],
  [1_00_00_000, 'Cr'],
];

const oneDecimal = (v: number): number => Math.round(v * 10) / 10;

/** A non-negative whole number in compact Indian units with at most one decimal: 950, 12K, 12.5K, 1.2L, 1.5Cr. */
function compact(n: number): string {
  let u = UNITS.findLastIndex(([size]) => n >= size);
  if (u < 0) return String(Math.round(n));
  // Rounding can reach the next unit (99,999 → 100K): write it in that unit (1L).
  const next = UNITS[u + 1];
  if (next && oneDecimal(n / UNITS[u]![0]) * UNITS[u]![0] >= next[0]) u += 1;
  const [size, suffix] = UNITS[u]!;
  return `${String(oneDecimal(n / size))}${suffix}`;
}

/** Paise → compact whole rupees for an axis: ₹950, ₹12K, ₹1.2L, ₹1.5Cr. */
export function rupeesShort(paise: number): string {
  const rupees = Math.round(paise / 100);
  return `${rupees < 0 ? MINUS : ''}${RUPEE}${compact(Math.abs(rupees))}`;
}

/** Paise → whole rupees with Indian grouping, for tooltips and tables: ₹1,23,450 (never rounded to a unit). */
export function rupeesFull(paise: number): string {
  const rupees = Math.round(paise / 100);
  return `${rupees < 0 ? MINUS : ''}${RUPEE}${groupIndian(String(Math.abs(rupees)))}`;
}

/** A count for an axis: in full under 10,000 (9,999), then compact (12K, 1.5L). */
export function countShort(n: number): string {
  const abs = Math.abs(Math.round(n));
  return `${n < 0 ? MINUS : ''}${abs < 10_000 ? groupIndian(String(abs)) : compact(abs)}`;
}

/** A count in full with Indian grouping: 1,23,456. */
export function countFull(n: number): string {
  const abs = Math.abs(Math.round(n));
  return `${n < 0 ? MINUS : ''}${groupIndian(String(abs))}`;
}

export type ValueFormat = 'rupees' | 'count';

/** The full figure (tooltips, tables, accessible names) for a value in the given format. */
export const full = (format: ValueFormat, v: number): string => (format === 'rupees' ? rupeesFull(v) : countFull(v));

/** The axis tick for a value: plain 0 at the origin, else compact. */
export const tick = (format: ValueFormat, v: number): string => (v === 0 ? '0' : format === 'rupees' ? rupeesShort(v) : countShort(v));

export type Direction = 'up' | 'down' | 'flat';

/**
 * Change against the previous period: '+12%', '−8%', '+8.4%' (one decimal under 10%), '0%'; '—' (flat) when the
 * previous value is 0 and there is nothing to compare.
 */
export function pct(curr: number, prev: number): { text: string; dir: Direction } {
  if (prev === 0) return { text: '—', dir: 'flat' };
  const change = ((curr - prev) / Math.abs(prev)) * 100;
  const abs = Math.abs(change);
  const rounded = abs < 10 ? Math.round(abs * 10) / 10 : Math.round(abs);
  if (rounded === 0) return { text: '0%', dir: 'flat' };
  return change > 0 ? { text: `+${rounded}%`, dir: 'up' } : { text: `${MINUS}${rounded}%`, dir: 'down' };
}

/** Cuts a label to at most `max` characters, ending in an ellipsis when it was cut. */
export function truncate(label: string, max: number): string {
  const chars = [...label];
  if (chars.length <= max) return label;
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`;
}
