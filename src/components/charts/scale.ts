/** Linear scale: maps [d0, d1] onto [r0, r1]. A zero-width domain maps everything to r0. */
export function linear([d0, d1]: [number, number], [r0, r1]: [number, number]): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => r0;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

export interface Band {
  /** Width of one slot. */
  step: number;
  /** Width of the band inside a slot (the slot less its padding). */
  bandwidth: number;
  /** Left edge of band i. */
  start: (i: number) => number;
  /** Centre of slot i. */
  center: (i: number) => number;
}

/** Band scale: n equal slots across the range, each with a centred band of (1 − padding) of the slot. */
export function band(n: number, [r0, r1]: [number, number], padding: number): Band {
  const step = n > 0 ? (r1 - r0) / n : 0;
  const bandwidth = step * (1 - padding);
  return {
    step,
    bandwidth,
    start: (i) => r0 + i * step + (step - bandwidth) / 2,
    center: (i) => r0 + i * step + step / 2,
  };
}

const NICE = [1, 2, 2.5, 5, 10];

/**
 * Clean ticks from 0 up to at least max, about `count` steps, on a 1-2-2.5-5 step. Values are whole (paise,
 * passes), so every step is a whole number (2.5 is skipped where it would give 2.5 / 7.5). max 0 (all-zero data)
 * gives just [0].
 */
export function niceTicks(max: number, count: number): number[] {
  if (!(max > 0)) return [0];
  const raw = max / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = NICE.map((n) => n * mag).find((s) => Number.isInteger(s) && s >= raw) ?? Math.max(1, 10 * mag);
  const top = Math.ceil(max / step);
  return Array.from({ length: top + 1 }, (_, i) => i * step);
}
