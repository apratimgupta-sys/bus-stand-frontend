import { describe, expect, it } from 'vitest';
import { presetRange, validateCustom } from '@/admin/dashboard/ranges';

describe('presetRange (IST business dates)', () => {
  it('today and yesterday', () => {
    expect(presetRange('today', '2026-12-11')).toEqual({ from: '2026-12-11', to: '2026-12-11' });
    expect(presetRange('yesterday', '2026-12-11')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
  });

  it('7d and 30d end today and count today', () => {
    expect(presetRange('7d', '2026-12-11')).toEqual({ from: '2026-12-05', to: '2026-12-11' });
    expect(presetRange('30d', '2026-12-11')).toEqual({ from: '2026-11-12', to: '2026-12-11' });
  });

  it('crosses a month end and a year end', () => {
    expect(presetRange('yesterday', '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(presetRange('7d', '2027-01-03')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(presetRange('30d', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
  });

  it('leap day', () => {
    expect(presetRange('yesterday', '2028-03-01')).toEqual({ from: '2028-02-29', to: '2028-02-29' });
    expect(presetRange('lastMonth', '2028-03-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('thisMonth runs from the 1st to today, on the 1st too', () => {
    expect(presetRange('thisMonth', '2026-12-11')).toEqual({ from: '2026-12-01', to: '2026-12-11' });
    expect(presetRange('thisMonth', '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-01' });
  });

  it('lastMonth is the whole previous month, across a year end', () => {
    expect(presetRange('lastMonth', '2026-12-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('lastMonth', '2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('lastMonth', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('follows the IST date it is given, not the device zone (just after IST midnight)', async () => {
    const { istDate } = await import('@/core/businessDate');
    const today = istDate(new Date('2026-12-31T18:30:00Z')); // 00:00 IST on 1 Jan
    expect(today).toBe('2027-01-01');
    expect(presetRange('today', today)).toEqual({ from: '2027-01-01', to: '2027-01-01' });
    expect(presetRange('thisMonth', today)).toEqual({ from: '2027-01-01', to: '2027-01-01' });
  });
});

describe('validateCustom', () => {
  const today = '2026-12-11';
  it('accepts a good range, one day, today, the first allowed day, and exactly 366 days', () => {
    expect(validateCustom('2026-12-01', '2026-12-11', today)).toBeNull();
    expect(validateCustom('2026-12-11', '2026-12-11', today)).toBeNull();
    expect(validateCustom('2020-01-01', '2020-01-31', today)).toBeNull();
    expect(validateCustom('2025-12-11', '2026-12-11', today)).toBeNull(); // 366 days, both ends counted
    expect(validateCustom('2024-01-01', '2024-12-31', today)).toBeNull(); // leap year, 366 days
  });

  it('from after to', () => {
    expect(validateCustom('2026-12-10', '2026-12-09', today)).toBe('admin.dashboard.range.fromAfterTo');
  });

  it('to after today', () => {
    expect(validateCustom('2026-12-10', '2026-12-12', today)).toBe('admin.dashboard.range.toInFuture');
  });

  it('from before 2020-01-01', () => {
    expect(validateCustom('2019-12-31', '2020-01-05', today)).toBe('admin.dashboard.range.tooEarly');
  });

  it('367 days is too long', () => {
    expect(validateCustom('2025-12-10', '2026-12-11', today)).toBe('admin.dashboard.range.tooLong');
    expect(validateCustom('2024-01-01', '2025-01-01', today)).toBe('admin.dashboard.range.tooLong');
  });

  it('a missing or impossible date', () => {
    expect(validateCustom('', '2026-12-11', today)).toBe('admin.dashboard.range.incomplete');
    expect(validateCustom('2026-02-30', '2026-12-11', today)).toBe('admin.dashboard.range.incomplete');
  });
});
