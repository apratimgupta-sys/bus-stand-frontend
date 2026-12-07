// Same rules as the server (backend Domain/Keys.cs); shared/test-vectors.json checks both.

/** Uppercase, with every character other than ASCII letters and digits removed. */
export function regKey(s: string): string {
  return s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

// JS \s plus U+0085 equals the server's char.IsWhiteSpace plus U+FEFF.
const WHITESPACE_RUN = /[\s\u0085]+/g;

/** Lowercase, trimmed, inner whitespace runs collapsed to one space. */
export function nameKey(s: string): string {
  return s.replace(WHITESPACE_RUN, ' ').trim().toLowerCase();
}
