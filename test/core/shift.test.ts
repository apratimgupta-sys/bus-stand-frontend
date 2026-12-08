import { describe, expect, it } from 'vitest';
import { istDate } from '@/core/businessDate';
import { shiftOf } from '@/core/shift';

describe('shiftOf', () => {
  it.each([
    ['2026-12-03T07:29:59Z', 'morning'], // 12:59:59 IST
    ['2026-12-03T07:29:59.999Z', 'morning'], // 12:59:59.999 IST
    ['2026-12-03T07:30:00Z', 'evening'], // 13:00:00 IST
    ['2026-12-03T07:30:00.001Z', 'evening'],
    ['2026-12-02T22:30:00Z', 'morning'], // 04:00 IST on 12-03
    ['2026-12-03T16:30:00Z', 'evening'], // 22:00 IST
    ['2026-12-03T18:29:59Z', 'evening'], // 23:59:59 IST, still 12-03
    ['2026-12-03T18:29:59.999Z', 'evening'],
    ['2026-12-03T18:30:00Z', 'morning'], // 00:00:00 IST on 12-04
    ['2026-12-03T00:00:00Z', 'morning'], // UTC midnight is 05:30 IST
    ['2026-12-03T12:00:00Z', 'evening'], // UTC noon is 17:30 IST
  ] as const)('%s -> %s', (iso, shift) => {
    expect(shiftOf(new Date(iso))).toBe(shift);
  });

  it('follows the same instant as the business date around IST midnight', () => {
    const before = new Date('2026-12-03T18:29:59Z');
    const after = new Date('2026-12-03T18:30:00Z');
    expect([istDate(before), shiftOf(before)]).toEqual(['2026-12-03', 'evening']);
    expect([istDate(after), shiftOf(after)]).toEqual(['2026-12-04', 'morning']);
  });

  it('reads the instant, not the device time zone (offset text gives the same answer)', () => {
    expect(shiftOf(new Date('2026-12-03T12:59:59+05:30'))).toBe('morning');
    expect(shiftOf(new Date('2026-12-03T13:00:00+05:30'))).toBe('evening');
    expect(shiftOf(new Date('2026-12-03T02:30:00-05:00'))).toBe('evening'); // 07:30Z = 13:00 IST
  });
});
