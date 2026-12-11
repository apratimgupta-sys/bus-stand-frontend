import { describe, expect, it } from 'vitest';
import { countFull, countShort, pct, rupeesFull, rupeesShort, truncate } from '@/components/charts/format';

describe('rupeesShort (axes): compact Indian units from paise', () => {
  it('hundreds in full', () => {
    expect(rupeesShort(95000)).toBe('₹950');
    expect(rupeesShort(0)).toBe('₹0');
  });
  it('thousands as K', () => {
    expect(rupeesShort(1200000)).toBe('₹12K');
    expect(rupeesShort(1250000)).toBe('₹12.5K');
  });
  it('lakhs as L, crores as Cr', () => {
    expect(rupeesShort(12000000)).toBe('₹1.2L');
    expect(rupeesShort(1500000000)).toBe('₹1.5Cr');
  });
  it('rounding up to the next unit moves to that unit', () => {
    expect(rupeesShort(9999900)).toBe('₹1L');
  });
});

describe('rupeesFull (tooltips, tables): whole rupees with Indian grouping', () => {
  it('groups lakhs', () => {
    expect(rupeesFull(12345000)).toBe('₹1,23,450');
    expect(rupeesFull(0)).toBe('₹0');
  });
  it('rounds paise to whole rupees', () => {
    expect(rupeesFull(12345)).toBe('₹123');
  });
  it('negative with a real minus sign', () => {
    expect(rupeesFull(-125000)).toBe('−₹1,250');
  });
});

describe('counts', () => {
  it('in full under 10,000, then compact', () => {
    expect(countShort(600)).toBe('600');
    expect(countShort(9999)).toBe('9,999');
    expect(countShort(12000)).toBe('12K');
    expect(countShort(150000)).toBe('1.5L');
  });
  it('countFull groups the Indian way', () => {
    expect(countFull(123456)).toBe('1,23,456');
  });
});

describe('pct', () => {
  it('previous 0 has nothing to compare: —, flat', () => {
    expect(pct(100, 0)).toEqual({ text: '—', dir: 'flat' });
    expect(pct(0, 0)).toEqual({ text: '—', dir: 'flat' });
  });
  it('a rise', () => {
    expect(pct(112, 100)).toEqual({ text: '+12%', dir: 'up' });
  });
  it('a fall, with a real minus sign', () => {
    expect(pct(92, 100)).toEqual({ text: '−8%', dir: 'down' });
  });
  it('small changes keep one decimal; no change is flat', () => {
    expect(pct(1084, 1000)).toEqual({ text: '+8.4%', dir: 'up' });
    expect(pct(100, 100)).toEqual({ text: '0%', dir: 'flat' });
  });
});

describe('truncate', () => {
  it('leaves short labels alone and cuts long ones with an ellipsis', () => {
    expect(truncate('Car', 10)).toBe('Car');
    expect(truncate('Goods vehicle (heavy)', 10)).toBe('Goods veh…');
  });
});
