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
 * Older trade has digits only after TC, so TC followed by letters (JH01TCA123) is a state series.
 * State, BH, vintage, trade and series-less state (SS + 2-digit district + number) pad the number to 4.
 */
export function checkReg(input: string): RegCheck {
  const { key, canonical, format } = analyse(input);
  return { key, canonical, format };
}

/**
 * Every spelling a number may have been saved under, most likely first: the canonical (padded) one,
 * the typed key, and every padding of the serial in between for the formats `checkReg` pads. Rows
 * saved before the format check keep the spelling they were typed in. Empty for a blank input.
 */
export function keySpellings(input: string): string[] {
  const a = analyse(input);
  if (a.key === '') return [];
  const out = [a.canonical, a.key];
  if (a.parts) {
    const [prefix, serial, suffix] = a.parts;
    const n = String(Number(serial));
    for (let len = n.length; len <= 4; len++) out.push(`${prefix}${n.padStart(len, '0')}${suffix}`);
  }
  return [...new Set(out)];
}

interface Analysis extends RegCheck {
  /** prefix, serial, suffix of a padded number; absent when the format is not padded. */
  parts?: [string, string, string];
}

function analyse(input: string): Analysis {
  const key = regKey(input);
  const none: Analysis = { key, canonical: key, format: null };
  if (key === '' || key.length > MAX_LEN) return none;
  let m: RegExpExecArray | null;
  const ss = key.slice(0, 2);
  const known = STATE_CODES.has(ss);
  const ok = (format: RegFormat, canonical = key, parts?: [string, string, string]): Analysis =>
    canonical.length > MAX_LEN ? none : { key, canonical, format, ...(parts ? { parts } : {}) };
  const padded = (format: RegFormat, prefix: string, serial: string, suffix = ''): Analysis =>
    ok(format, `${prefix}${padNumber(serial)}${suffix}`, [prefix, serial, suffix]);

  m = /^([A-Z]{2}\d{2}[A-J]\d{4}TC)(\d{1,4})$/.exec(key);
  if (known && m) return padded('trade', m[1] ?? '', m[2] ?? '');
  m = /^([A-Z]{2}\d{1,2}TC)(\d{1,4})$/.exec(key);
  if (known && m) return padded('trade', m[1] ?? '', m[2] ?? '');

  m = /^(\d{2}BH)(\d{1,4})([A-Z]{1,2})$/.exec(key);
  if (m) return padded('bh', m[1] ?? '', m[2] ?? '', m[3] ?? '');

  m = /^([A-Z]{2}VA[A-Z]{2})(\d{1,4})$/.exec(key);
  if (known && m) return padded('vintage', m[1] ?? '', m[2] ?? '');

  if (/^T\d{4}[A-Z]{2}\d{4}[A-Z]{1,2}$/.test(key) && STATE_CODES.has(key.slice(5, 7))) {
    return ok('temporary');
  }

  m = /^([A-Z]{2}\d{1,2}[A-Z]{1,3})(\d{1,4})$/.exec(key);
  if (known && m) return padded('state', m[1] ?? '', m[2] ?? '');
  // Series-less: SS + 2-digit district + 1-4 digit number (padded). One-digit district: not recognised.
  m = /^([A-Z]{2}\d{2})(\d{1,4})$/.exec(key);
  if (known && m) return padded('state', m[1] ?? '', m[2] ?? '');
  // A state code with only a district (JH01, JH1) has no number: not an 'old' plate either.
  if (known && /^[A-Z]{2}\d{1,2}$/.test(key)) return none;

  if (/^\d{2}[A-Z]\d{6}[A-Z]$/.test(key)) return ok('armed');
  if (/^\d{1,3}[A-Z]?(CD|CC|UN|IOD)\d{1,4}$/.test(key)) return ok('diplomatic');
  if (/^[A-Z]{1,3}\d{1,4}$/.test(key)) return ok('old');
  return none;
}
