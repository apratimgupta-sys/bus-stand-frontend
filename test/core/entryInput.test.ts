import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { amountError, ticketsError } from '../../src/core/entryInput';

// Stub translator: returns the key so the tests can assert which message was chosen.
const t = ((key: string) => key) as unknown as TFunction;

describe('ticketsError', () => {
  it('accepts a whole number and returns it as a number', () => {
    expect(ticketsError(' 12 ', t)).toEqual({ value: 12, error: null });
  });

  it('treats empty text as neither a value nor an error', () => {
    expect(ticketsError('  ', t)).toEqual({ value: null, error: null });
  });

  it('rejects a non-number', () => {
    expect(ticketsError('1.5', t)).toEqual({ value: null, error: 'entry.errTicketsInvalid' });
  });

  it('rejects a count over the maximum', () => {
    expect(ticketsError('10001', t)).toEqual({ value: null, error: 'entry.errTicketsMax' });
  });
});

describe('amountError', () => {
  it('accepts rupee text and returns whole paise', () => {
    expect(amountError('1,26,500.5', t)).toEqual({ value: 12650050, error: null });
  });

  it('rejects a non-number', () => {
    expect(amountError('abc', t)).toEqual({ value: null, error: 'entry.errAmountInvalid' });
  });

  it('rejects a decimal comma', () => {
    expect(amountError('126,50', t)).toEqual({ value: null, error: 'entry.errAmountInvalid' });
  });

  it('rejects more than two decimal places', () => {
    expect(amountError('126.505', t)).toEqual({ value: null, error: 'entry.errAmountDecimals' });
  });

  it('rejects an amount over the maximum', () => {
    expect(amountError('10,00,00,000.01', t)).toEqual({ value: null, error: 'entry.errAmountMax' });
  });
});
