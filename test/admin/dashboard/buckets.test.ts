import { describe, expect, it } from 'vitest';
import { bucketEnd, bucketLabel, bucketSpan } from '@/admin/dashboard/buckets';

describe('buckets', () => {
  it('ends a bucket on its last day', () => {
    expect(bucketEnd('2026-12-03', 'day')).toBe('2026-12-03');
    expect(bucketEnd('2026-11-30', 'week')).toBe('2026-12-06');
    expect(bucketEnd('2026-02-01', 'month')).toBe('2026-02-28');
    expect(bucketEnd('2028-02-01', 'month')).toBe('2028-02-29');
    expect(bucketEnd('2026-12-01', 'month')).toBe('2026-12-31');
  });

  it('keeps a bucket inside the range on screen', () => {
    const range = { from: '2026-10-28', to: '2026-11-17' };
    expect(bucketSpan('2026-10-26', 'week', range)).toEqual({ from: '2026-10-28', to: '2026-11-01' });
    expect(bucketSpan('2026-11-16', 'week', range)).toEqual({ from: '2026-11-16', to: '2026-11-17' });
    expect(bucketSpan('2026-11-02', 'week', range)).toEqual({ from: '2026-11-02', to: '2026-11-08' });
    expect(bucketSpan('2026-11-01', 'month', range)).toEqual({ from: '2026-11-01', to: '2026-11-17' });
  });

  it('labels days and weeks by their first day and months by name', () => {
    expect(bucketLabel('2026-12-03', 'day')).toBe('3 Dec');
    expect(bucketLabel('2026-11-30', 'week')).toBe('30 Nov');
    expect(bucketLabel('2026-11-01', 'month')).toBe('Nov 2026');
  });
});
