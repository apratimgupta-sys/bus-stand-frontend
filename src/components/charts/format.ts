import { t } from 'i18next';
import { groupIndian } from '@/core/money';

/** Real minus sign (U+2212), as the design system writes negatives: −₹1,250, −8%. */
const MINUS = '−';
const RUPEE = '₹';

/** Each unit and its text: "{{n}}K" in English, "{{n}} हज़ार" (no-break space) in Hindi. */
const UNITS: [number, string][] = [
  [1_000, 'chart.thousand'],
  [1_00_000, 'chart.lakh'],
  [1_00_00_000, 'chart.crore'],
];

const oneDecimal = (v: number): number => Math.round(v * 10) / 10;

/** A non-negative whole number in compact Indian units with at most one decimal: 950, 12K, 12.5K, 1.2L, 1.5Cr (Hindi: 12.5 हज़ार). */
function compact(n: number): string {
  let u = UNITS.findLastIndex(([size]) => n >= size);
  if (u < 0) return String(Math.round(n));
  // Rounding can reach the next unit (99,999 → 100K): write it in that unit (1L).
  const next = UNITS[u + 1];
  if (next && oneDecimal(n / UNITS[u]![0]) * UNITS[u]![0] >= next[0]) u += 1;
  const [size, text] = UNITS[u]!;
  return t(text, { n: String(oneDecimal(n / size)) });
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

/** A letter with its signs; joined consonants stay whole (क्टू, म्पो). */
const LETTER = /(?:\P{M}\p{M}*?\u094d\u200d?)*\P{M}\p{M}*|\p{M}+/gu;

export const isDevanagari = (text: string): boolean => /\p{Script=Devanagari}/u.test(text);

/**
 * A text as whole letters: in Devanagari a vowel sign belongs to its consonant. Devanagari never goes to
 * Intl.Segmenter, which splits joined consonants (ट् | रै) in browsers from before Unicode 15.1.
 */
export function letters(text: string): string[] {
  // Missing in older browsers, whatever the TypeScript library says.
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  return Segmenter && !isDevanagari(text) ? Array.from(new Segmenter().segment(text), (s) => s.segment) : (text.match(LETTER) ?? []);
}

/** A Devanagari letter with its signs is about this much wider than an average Latin character. */
const DEVANAGARI_WIDTH = 1.5;

/** The estimated width of a label in px; `latinChar` is the average px per Latin character at its size. */
export function labelWidth(label: string, latinChar: number): number {
  return letters(label).reduce((px, l) => px + (isDevanagari(l) ? latinChar * DEVANAGARI_WIDTH : latinChar), 0);
}

/** How many of a label's letters fit in `px`, by its own average letter. */
export function fitChars(label: string, px: number, latinChar: number): number {
  return Math.floor((px * letters(label).length) / Math.max(1, labelWidth(label, latinChar)));
}

/** Cuts a label to at most `max` letters, ending in an ellipsis when it was cut. */
export function truncate(label: string, max: number): string {
  const all = letters(label);
  if (all.length <= max) return label;
  return `${all.slice(0, Math.max(1, max - 1)).join('')}…`;
}
