import { MAX_AMOUNT_PAISE, MAX_REASON, MAX_TICKETS } from '@/core/limits';
import { ValidationError } from '@/core/errors';

export function checkTickets(v: number): void {
  if (!Number.isInteger(v) || v < 0 || v > MAX_TICKETS) throw new ValidationError('tickets');
}

export function checkAmountPaise(v: number): void {
  if (!Number.isSafeInteger(v) || v < 0 || v > MAX_AMOUNT_PAISE) throw new ValidationError('amountPaise');
}

/** Trimmed text that must be 1..max characters. Returns the trimmed value. */
export function checkText(field: string, v: string, max: number): string {
  const t = typeof v === 'string' ? v.trim() : '';
  // U+0000 cannot be stored by the server's database (contract section 5)
  if (t.length === 0 || t.length > max || t.includes('\u0000')) throw new ValidationError(field);
  return t;
}

export const checkReason = (v: string) => checkText('reason', v, MAX_REASON);
