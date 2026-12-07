const RUPEE = '₹';

/** Groups digits the Indian way: last three, then pairs (3,85,200). */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',');
  return `${head},${digits.slice(-3)}`;
}

/** Whole paise -> "₹ 3,85,200.00". */
export function formatPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}${RUPEE} ${groupIndian(String(rupees))}.${rest}`;
}

/** Rupees with no commas, or with commas only where Indian grouping puts them (12,600 or 1,26,000). */
const RUPEES = /^(\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?$/;

/**
 * Rupee text typed by a person -> whole paise, or null when it is not a valid amount. A comma anywhere
 * else (a decimal comma such as "126,50", western grouping) is refused, never dropped.
 */
export function parseRupeesToPaise(s: string): number | null {
  const m = RUPEES.exec(s.trim());
  if (!m) return null;
  const paise = Number((m[1] ?? '').replace(/,/g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  return Number.isSafeInteger(paise) ? paise : null;
}
