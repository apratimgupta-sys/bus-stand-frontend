import { describe, it, expect } from 'vitest';
import { istDate, msUntilNextIstMidnight } from '../../src/core/businessDate';

describe('msUntilNextIstMidnight', () => {
  it.each([
    ['2026-12-03T18:29:00Z', 60_000], // 23:59 IST
    ['2026-12-03T18:30:00Z', 86_400_000], // exactly midnight IST: the next one is a day away
    ['2026-12-03T08:30:00Z', 10 * 3_600_000], // 14:00 IST
  ])('%s -> %d ms', (iso, ms) => {
    expect(msUntilNextIstMidnight(new Date(iso))).toBe(ms);
  });

  it('lands on the next business date', () => {
    const at = new Date('2026-12-03T10:17:23.456Z');
    expect(istDate(new Date(at.getTime() + msUntilNextIstMidnight(at)))).toBe('2026-12-04');
  });
});
