import { regKey } from './keys';

export { regKey };

export type RegFormat =
  | 'state'
  | 'bh'
  | 'vintage'
  | 'temporary'
  | 'trade'
  | 'armed'
  | 'diplomatic'
  | 'old';

export interface RegCheck {
  key: string;
  canonical: string;
  format: RegFormat | null;
}

/** Current state/UT codes plus old ones still on plates (OR, UA, DN). */
export const STATE_CODES: ReadonlySet<string> = new Set(
  'AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS UA UK UP WB'.split(
    ' ',
  ),
);

const MAX_LEN = 20;

const padNumber = (n: string) => n.padStart(4, '0');

/**
 * Precedence (first match wins), most specific first:
 * trade (2022+), trade (older), BH, vintage, temporary, state, armed, diplomatic, old.
 * Trade goes before state so JH01TC123 is a trade certificate and is not padded.
 * State numbers with no series letters (e.g. JH011234) are ambiguous between the district
 * and the number, so they are accepted but not padded.
 */
export function checkReg(input: string): RegCheck {
  const key = regKey(input);
  const none: RegCheck = { key, canonical: key, format: null };
  if (key === '' || key.length > MAX_LEN) return none;
  const ss = key.slice(0, 2);
  const known = STATE_CODES.has(ss);
  const ok = (format: RegFormat, canonical = key): RegCheck =>
    canonical.length > MAX_LEN ? none : { key, canonical, format };

  if (known && /^[A-Z]{2}\d{2}[A-J]\d{4}TC\d{1,4}$/.test(key)) return ok('trade');
  if (known && /^[A-Z]{2}\d{1,2}TC[A-Z0-9]{1,6}$/.test(key)) return ok('trade');

  let m = /^(\d{2}BH)(\d{1,4})([A-Z]{1,2})$/.exec(key);
  if (m) return ok('bh', `${m[1]}${padNumber(m[2] ?? '')}${m[3]}`);

  m = /^([A-Z]{2}VA[A-Z]{2})(\d{1,4})$/.exec(key);
  if (known && m) return ok('vintage', `${m[1]}${padNumber(m[2] ?? '')}`);

  if (/^T\d{4}[A-Z]{2}\d{4}[A-Z]{1,2}$/.test(key) && STATE_CODES.has(key.slice(5, 7))) {
    return ok('temporary');
  }

  m = /^([A-Z]{2}\d{1,2}[A-Z]{1,3})(\d{1,4})$/.exec(key);
  if (known && m) return ok('state', `${m[1]}${padNumber(m[2] ?? '')}`);
  if (known && /^[A-Z]{2}\d{2,6}$/.test(key)) {
    // no series letters: split between district and number is ambiguous
    return ok('state');
  }

  if (/^\d{2}[A-Z]\d{6}[A-Z]$/.test(key)) return ok('armed');
  if (/^\d{1,3}[A-Z]?(CD|CC|UN|IOD)\d{1,4}$/.test(key)) return ok('diplomatic');
  if (/^[A-Z]{1,3}\d{1,4}$/.test(key)) return ok('old');
  return none;
}
