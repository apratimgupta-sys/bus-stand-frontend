import { describe, expect, test } from 'vitest';
import { formatPaise, parseRupeesToPaise } from '../../src/core/money';

describe('rupee figures', () => {
  test('keeps ₹ on the same line as its figure', () => {
    expect(formatPaise(5000)).toBe('₹\u00a050.00');
    expect(formatPaise(-5000)).toBe('-₹\u00a050.00');
  });
});

describe('formatPaise', () => {
  test('Indian grouping', () => {
    expect(formatPaise(38520000)).toBe('₹\u00a03,85,200.00');
    expect(formatPaise(0)).toBe('₹\u00a00.00');
    expect(formatPaise(5)).toBe('₹\u00a00.05');
    expect(formatPaise(99900)).toBe('₹\u00a0999.00');
    expect(formatPaise(100000)).toBe('₹\u00a01,000.00');
    expect(formatPaise(1260000)).toBe('₹\u00a012,600.00');
    expect(formatPaise(1000000000)).toBe('₹\u00a01,00,00,000.00');
  });
});

describe('parseRupeesToPaise', () => {
  test.each([
    ['126', 12600],
    ['126.5', 12650],
    ['1,260.50', 126050],
    [' 126.05 ', 12605],
    ['0', 0],
    ['12,600', 1260000],
    ['1,26,000', 12600000],
    ['1,26,000.50', 12600050],
    ['10,00,00,000', 10000000000],
  ])('%j -> %j', (input, expected) => {
    expect(parseRupeesToPaise(input)).toBe(expected);
  });

  test('the three acceptance cases for Indian-grouped and decimal-comma input', () => {
    expect(parseRupeesToPaise('126,50')).toBeNull();
    expect(parseRupeesToPaise('1,26,500')).toBe(12650000);
    expect(parseRupeesToPaise('126.505')).toBeNull();
  });

  test.each(['126.555', '-1', '', '  ', 'abc', '1.2.3', '1e3', '.'])('%j -> null', (input) => {
    expect(parseRupeesToPaise(input)).toBeNull();
  });

  // A comma is only a thousands separator in Indian grouping; anywhere else (a decimal comma such as
  // "126,50", western grouping, stray commas) the text is refused rather than read 100 times too big.
  test.each(['126,50', '126,000', '1,260,000', ',126', '126,', '1,,260', '12,60', '1,26,00', '126,50.00'])(
    'comma outside Indian grouping: %j -> null',
    (input) => {
      expect(parseRupeesToPaise(input)).toBeNull();
    },
  );
});
