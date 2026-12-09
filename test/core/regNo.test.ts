import { describe, expect, test } from 'vitest';
import { checkReg, regKey, STATE_CODES } from '../../src/core/regNo';

describe('regKey', () => {
  test('uppercases and keeps only ASCII letters and digits', () => {
    expect(regKey('jh 01-ab/1234 ↑')).toBe('JH01AB1234');
  });
});

describe('checkReg accepts every spec example', () => {
  const cases: [string, string, string][] = [
    ['JH01AB1234', 'state', 'JH01AB1234'],
    ['DL3CAB0123', 'state', 'DL3CAB0123'],
    ['22BH1234AA', 'bh', '22BH1234AA'],
    ['MHVAAB0123', 'vintage', 'MHVAAB0123'],
    ['T1123JH0123A', 'temporary', 'T1123JH0123A'],
    ['JH01C0001TC0001', 'trade', 'JH01C0001TC0001'],
    ['JH01TC123', 'trade', 'JH01TC0123'],
    ['24B123456Z', 'armed', '24B123456Z'],
    ['199CD99', 'diplomatic', '199CD99'],
    ['1AUN12', 'diplomatic', '1AUN12'],
    ['BRP1234', 'old', 'BRP1234'],
  ];
  test.each(cases)('%s', (input, format, canonical) => {
    const r = checkReg(input);
    expect(r.format).toBe(format);
    expect(r.canonical).toBe(canonical);
    expect(r.canonical.length).toBeLessThanOrEqual(20);
  });
});

describe('checkReg normalisation', () => {
  test('ignores spaces, dashes and the army arrow, any case', () => {
    const r = checkReg(' jh-01 ab 1234 ');
    expect(r).toEqual({ key: 'JH01AB1234', canonical: 'JH01AB1234', format: 'state' });
    expect(checkReg('24 ↑ B 123456 Z').format).toBe('armed');
  });
  test('pads state and BH numbers to 4 digits', () => {
    expect(checkReg('JH01AB123').canonical).toBe('JH01AB0123');
    expect(checkReg('22BH12AA').canonical).toBe('22BH0012AA');
    expect(checkReg('MHVAAB12').canonical).toBe('MHVAAB0012');
  });
});

describe('checkReg rejects', () => {
  test.each(['JN01AB1234', 'JH01AB', 'ABCDEF', '123456789', 'JH01AB12345', 'JH01AB1234567890123456'])(
    '%s',
    (input) => {
      expect(checkReg(input).format).toBeNull();
    },
  );
  test('empty', () => {
    expect(checkReg('')).toEqual({ key: '', canonical: '', format: null });
  });
  test('21+ chars', () => {
    expect(checkReg('A'.repeat(21)).format).toBeNull();
  });
  test('temporary needs a state code', () => {
    expect(checkReg('T1123ZZ0123A').format).toBeNull();
  });
});

test('STATE_CODES has the listed codes', () => {
  expect(STATE_CODES.has('JH')).toBe(true);
  expect(STATE_CODES.has('OR')).toBe(true);
  expect(STATE_CODES.has('JN')).toBe(false);
});

describe('fix round 1: padding equivalence and series-less', () => {
  const same: [string, string, string][] = [
    ['JH01AB123', 'JH01AB0123', 'state'],
    ['JH01123', 'JH010123', 'state'],
    ['22BH12AA', '22BH0012AA', 'bh'],
    ['MHVAAB12', 'MHVAAB0012', 'vintage'],
    ['JH01TC123', 'JH01TC0123', 'trade'],
    ['JH01C0001TC1', 'JH01C0001TC0001', 'trade'],
  ];
  test.each(same)('%s == %s', (a, b, format) => {
    expect(checkReg(a).canonical).toBe(b);
    expect(checkReg(b).canonical).toBe(b);
    expect(checkReg(a).format).toBe(format);
  });
  test('series-less state', () => {
    expect(checkReg('JH011234').canonical).toBe('JH011234');
    expect(checkReg('JH01').format).toBeNull();
    expect(checkReg('JH12').format).toBeNull();
  });
  test('TC followed by letters is a state series', () => {
    const r = checkReg('JH01TCA123');
    expect(r.format).toBe('state');
    expect(r.canonical).toBe('JH01TCA0123');
  });
});
