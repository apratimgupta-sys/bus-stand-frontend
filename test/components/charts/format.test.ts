import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countFull, countShort, fitChars, labelWidth, letters, pct, rupeesFull, rupeesShort, truncate } from '@/components/charts/format';
import { setLanguage } from '@/i18n/language';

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

describe('axis amounts in Hindi', () => {
  beforeEach(() => setLanguage('hi'));

  it('use हज़ार, लाख and करोड़ after a no-break space', () => {
    expect(rupeesShort(50_000_00)).toBe('₹50\u00a0हज़ार');
    expect(rupeesShort(1_50_000_00)).toBe('₹1.5\u00a0लाख');
    expect(rupeesShort(2_00_00_000_00)).toBe('₹2\u00a0करोड़');
    expect(rupeesShort(-12_500_00)).toBe('−₹12.5\u00a0हज़ार');
    expect(countShort(12_000)).toBe('12\u00a0हज़ार');
  });
  it('small amounts and the next unit as in English', () => {
    expect(rupeesShort(950_00)).toBe('₹950');
    expect(rupeesShort(99_999_00)).toBe('₹1\u00a0लाख');
    expect(countShort(9_999)).toBe('9,999');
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

describe.each(['Intl.Segmenter', 'no Intl.Segmenter'])('truncate, with %s', (support) => {
  const real = Intl.Segmenter;
  beforeEach(() => {
    if (support !== 'Intl.Segmenter') (Intl as { Segmenter?: unknown }).Segmenter = undefined;
  });
  afterEach(() => {
    (Intl as { Segmenter?: unknown }).Segmenter = real;
  });

  it('leaves short labels alone and cuts long ones with an ellipsis', () => {
    expect(truncate('Car', 10)).toBe('Car');
    expect(truncate('Goods vehicle (heavy)', 10)).toBe('Goods veh…');
  });

  it('counts a Hindi letter with its vowel sign as one, so a label that fits is not cut', () => {
    expect(letters('गाड़ी')).toEqual(['गा', 'ड़ी']);
    expect(truncate('टेम्पो', 4)).toBe('टेम्पो');
    expect(truncate('दिसंबर', 4)).toBe('दिसंबर');
  });

  it('cuts Hindi between letters, never between a letter and its sign', () => {
    expect(truncate('माल वाहन', 4)).toBe('माल …');
    expect(truncate('दूसरे राज्य', 4)).toBe('दूसरे…');
    expect(truncate('गाड़ियां', 3)).toBe('गाड़ियां');
    expect(truncate('गाड़ियां', 2)).toBe('गा…');
    for (let max = 2; max < 12; max++) {
      const label = 'बस (झारखंड के अंदर)';
      const kept = truncate(label, max).replace('…', '');
      // The next character of the label starts a letter: it is not a sign of the last one kept.
      expect(label.slice(kept.length)).not.toMatch(/^\p{M}/u);
      expect(label.startsWith(kept)).toBe(true);
    }
  });
});

describe('joined consonants', () => {
  const real = Intl.Segmenter;
  afterEach(() => {
    (Intl as { Segmenter?: unknown }).Segmenter = real;
  });

  it('are never split, even where Intl.Segmenter splits them (browsers from before Unicode 15.1)', () => {
    // Such a browser ends a letter after every virama: ट् | रै.
    (Intl as { Segmenter?: unknown }).Segmenter = class {
      segment = (text: string) => (text.match(/\P{M}\p{M}*/gu) ?? []).map((segment) => ({ segment }));
    };
    expect(letters('ट्रैक्टर')).toEqual(['ट्रै', 'क्ट', 'र']);
    for (const label of ['ट्रैक्टर', 'अक्टूबर', 'टेम्पो', 'ऑटो रिक्शा', 'शिफ्ट']) {
      for (let max = 2; max < 8; max++) expect(truncate(label, max)).not.toMatch(/\u094d…/u);
    }
  });
});

describe('label width', () => {
  it('a Latin label is its characters times the average', () => {
    expect(labelWidth('10 Dec', 6.5)).toBe(39);
    expect(fitChars('10 Dec', 39, 6.5)).toBe(6);
  });
  it('Hindi letters are wider, so a Hindi label asks for more room and fewer of its letters fit', () => {
    expect(labelWidth('10 दिसंबर', 6.5)).toBeGreaterThan(7 * 6.5);
    expect(fitChars('10 दिसंबर', 39, 6.5)).toBeLessThan(6);
  });
});
