import i18n from 'i18next';
import { BusType } from './busType';
import { groupIndian } from './money';

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, '0');

/** "14:05" in IST for an ISO instant. */
export function istTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + IST_OFFSET_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "3 Dec" for a YYYY-MM-DD business date. */
export function dayMonth(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${i18n.t(`date.month${m}`)}`;
}

/** "3 Dec 2026" for a YYYY-MM-DD business date. */
export function dayMonthYear(date: string): string {
  return `${dayMonth(date)} ${date.slice(0, 4)}`;
}

/** "3 Dec, 14:05" in IST for an instant. */
export function dayMonthTime(at: Date): string {
  const d = new Date(at.getTime() + IST_OFFSET_MS).toISOString();
  return `${dayMonth(d.slice(0, 10))}, ${istTime(at.toISOString())}`;
}

export const busTypeLabel = (busType: number): string =>
  i18n.t(busType === BusType.Interstate ? 'counter.interstate' : 'counter.intrastate');

/** Paise as the text of an amount field: "12600", "1500.5" becomes "1500.50". */
export function paiseToInput(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, '0')}`;
}

/** A whole count with Indian digit grouping: 1,284. */
export const formatCount = (n: number): string => groupIndian(String(Math.abs(Math.trunc(n))));
