import { describe, expect, it } from 'vitest';
import { band, linear, niceTicks } from '@/components/charts/scale';

describe('linear', () => {
  it('maps the domain onto the range, inverted for a y axis', () => {
    const y = linear([0, 100], [200, 0]);
    expect(y(0)).toBe(200);
    expect(y(50)).toBe(100);
    expect(y(100)).toBe(0);
  });

  it('a zero-width domain maps everything to the start of the range (no NaN)', () => {
    const y = linear([0, 0], [200, 0]);
    expect(y(0)).toBe(200);
  });
});

describe('band', () => {
  it('splits the range into n equal steps with a padded band in each', () => {
    const b = band(4, [0, 400], 0.2);
    expect(b.step).toBe(100);
    expect(b.bandwidth).toBe(80);
    expect(b.start(0)).toBe(10);
    expect(b.center(0)).toBe(50);
    expect(b.center(3)).toBe(350);
  });

  it('copes with no bands', () => {
    const b = band(0, [0, 400], 0.2);
    expect(b.step).toBe(0);
    expect(b.bandwidth).toBe(0);
  });
});

describe('niceTicks', () => {
  it('0 (and so all-zero data) gives just the origin', () => {
    expect(niceTicks(0, 4)).toEqual([0]);
    expect(niceTicks(Math.max(0, 0, 0), 4)).toEqual([0]);
  });

  it('1 gives whole steps, never fractions of a pass or a paisa', () => {
    expect(niceTicks(1, 4)).toEqual([0, 1]);
  });

  it('950 rounds up to a clean step', () => {
    expect(niceTicks(950, 4)).toEqual([0, 250, 500, 750, 1000]);
  });

  it('123456 uses a 1-2-2.5-5 step and covers the max', () => {
    expect(niceTicks(123456, 4)).toEqual([0, 50000, 100000, 150000]);
  });

  it('9 and 10 passes get whole-number ticks, not 2.5 / 7.5', () => {
    expect(niceTicks(9, 4)).toEqual([0, 5, 10]);
    expect(niceTicks(10, 4)).toEqual([0, 5, 10]);
  });

  it('every tick is a whole number', () => {
    for (let max = 1; max <= 200; max++) {
      for (const count of [2, 3, 4, 5]) {
        const ticks = niceTicks(max, count);
        expect(ticks.every(Number.isInteger), `niceTicks(${max}, ${count}) = ${ticks.join(',')}`).toBe(true);
        expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      }
    }
  });

  it('the last tick always reaches the max', () => {
    for (const max of [3, 7, 42, 999, 1001, 5_00_000, 12_34_56_789]) {
      const ticks = niceTicks(max, 4);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThanOrEqual(6);
    }
  });
});
