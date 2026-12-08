import { describe, expect, it } from 'vitest';
import { feeFor, type FeeLike } from '@/core/fees';

const row = (over: Partial<FeeLike> & { feePaise: number; effectiveFrom: string }): FeeLike => ({
  id: `f-${over.feePaise}-${over.effectiveFrom}`,
  vehicleTypeId: 'car',
  createdAt: '2026-12-01T00:00:00+00:00',
  ...over,
});

describe('feeFor', () => {
  it('is null with no history, for an unknown type, or when every row starts later', () => {
    expect(feeFor([], 'car', '2026-12-08')).toBeNull();
    expect(feeFor([row({ feePaise: 5000, effectiveFrom: '2000-01-01' })], 'tempo', '2026-12-08')).toBeNull();
    expect(feeFor([row({ feePaise: 5000, effectiveFrom: '2026-12-09' })], 'car', '2026-12-08')).toBeNull();
  });

  it('takes the latest row starting on or before the date, whatever the list order', () => {
    const history = [
      row({ feePaise: 6000, effectiveFrom: '2026-12-10' }),
      row({ feePaise: 5000, effectiveFrom: '2000-01-01' }),
      row({ feePaise: 5500, effectiveFrom: '2026-12-08' }),
      row({ feePaise: 2000, effectiveFrom: '2026-12-09', vehicleTypeId: 'tempo' }),
    ];
    expect(feeFor(history, 'car', '2026-12-07')).toBe(5000);
    expect(feeFor(history, 'car', '2026-12-08')).toBe(5500); // effective on the day itself
    expect(feeFor(history, 'car', '2026-12-09')).toBe(5500); // the tempo row is another type
    expect(feeFor(history, 'car', '2026-12-10')).toBe(6000);
    expect(feeFor([...history].reverse(), 'car', '2026-12-09')).toBe(5500);
  });

  it('breaks a tie on the start date by the latest change (instants, not text)', () => {
    const a = row({ id: 'a', feePaise: 5000, effectiveFrom: '2026-12-08', createdAt: '2026-12-08T10:00:00+05:30' }); // 04:30Z
    const b = row({ id: 'b', feePaise: 7000, effectiveFrom: '2026-12-08', createdAt: '2026-12-08T04:31:00Z' });
    expect(feeFor([a, b], 'car', '2026-12-08')).toBe(7000);
    expect(feeFor([b, a], 'car', '2026-12-08')).toBe(7000);
  });

  it('a later start date wins over a later change', () => {
    const older = row({ feePaise: 5000, effectiveFrom: '2026-12-08', createdAt: '2026-12-08T09:00:00Z' });
    const changedEarlier = row({ feePaise: 4000, effectiveFrom: '2026-12-09', createdAt: '2026-12-01T09:00:00Z' });
    expect(feeFor([older, changedEarlier], 'car', '2026-12-09')).toBe(4000);
  });
});
