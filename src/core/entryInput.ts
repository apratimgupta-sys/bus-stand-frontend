import type { TFunction } from 'i18next';
import { formatCount } from './display';
import { MAX_AMOUNT_PAISE, MAX_TICKETS } from './limits';
import { formatPaise, parseRupeesToPaise } from './money';

export interface Parsed {
  value: number | null;
  error: string | null;
}

/** Tickets text -> whole number. Empty is neither a value nor an error. */
export function ticketsError(text: string, t: TFunction): Parsed {
  const s = text.trim();
  if (s === '') return { value: null, error: null };
  if (!/^\d+$/.test(s)) return { value: null, error: t('entry.errTicketsInvalid') };
  const n = Number(s);
  if (n > MAX_TICKETS) return { value: null, error: t('entry.errTicketsMax', { max: formatCount(MAX_TICKETS) }) };
  return { value: n, error: null };
}

/** Rupee text -> whole paise. Empty is neither a value nor an error. */
export function amountError(text: string, t: TFunction): Parsed {
  const s = text.trim();
  if (s === '') return { value: null, error: null };
  if (/^[\d,]*\.\d{3,}$/.test(s)) return { value: null, error: t('entry.errAmountDecimals') };
  const paise = parseRupeesToPaise(s);
  if (paise === null) return { value: null, error: t('entry.errAmountInvalid') };
  if (paise > MAX_AMOUNT_PAISE) return { value: null, error: t('entry.errAmountMax', { max: formatPaise(MAX_AMOUNT_PAISE) }) };
  return { value: paise, error: null };
}
