import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportSheet, importSheet, parseCsv } from '../../scripts/language-sheet.mjs';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(WEB, 'scripts', 'language-sheet.mjs');
const REAL_EN = join(WEB, 'src', 'i18n', 'en.json');
const REAL_HI = join(WEB, 'src', 'i18n', 'hi.json');
const HEADER = ['Key', 'Screen', 'English', 'Hindi', 'Correction'];

type Tree = { [key: string]: string | Tree };

let dir: string;
let en: string;
let hi: string;
let sheet: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lang-sheet-'));
  en = join(dir, 'en.json');
  hi = join(dir, 'hi.json');
  sheet = join(dir, 'sheet.csv');
  copyFileSync(REAL_EN, en);
  copyFileSync(REAL_HI, hi);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Every text of a file as [key, text] in file order, read here without the script. */
function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]) => (typeof v === 'string' ? [[prefix + k, v]] : leaves(v, `${prefix}${k}.`))) as [string, string][];
}
const readTree = (file: string): Tree => JSON.parse(readFileSync(file, 'utf8'));
const lookup = (tree: Tree, key: string): string | undefined => {
  let node: string | Tree | undefined = tree;
  for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined;
  return typeof node === 'string' ? node : undefined;
};
const hiBytes = () => readFileSync(hi, 'utf8');
const hiValue = (key: string) => lookup(readTree(hi), key)!;

/** A quoted cell; always quoted here so the tests do not depend on the script's quoting. */
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

type SheetOpts = {
  hindi?: Record<string, string>;
  eol?: string;
  bom?: boolean;
  header?: string[];
  delimiter?: string;
  /** Changes the records (header first) before they are written: removes, reorders, adds rows. */
  transform?: (lines: string[]) => string[];
};

/** A sheet made from the copies, with the given corrections. */
function buildSheet(corrections: Record<string, string> = {}, opts: SheetOpts = {}) {
  const enTree = readTree(en);
  const hiTree = readTree(hi);
  const delimiter = opts.delimiter ?? ',';
  const cell = (v: string) => q(v);
  let lines = [(opts.header ?? HEADER).map(cell).join(delimiter)];
  for (const [key, english] of leaves(enTree)) {
    const hindi = opts.hindi?.[key] ?? lookup(hiTree, key) ?? '';
    lines.push([key, 'Whole app', english, hindi, corrections[key] ?? ''].map(cell).join(delimiter));
  }
  if (opts.transform) lines = opts.transform(lines);
  writeFileSync(sheet, (opts.bom === false ? '' : '\uFEFF') + lines.join(opts.eol ?? '\r\n') + (opts.eol ?? '\r\n'));
}

const run = (corrections: Record<string, string> = {}, opts?: SheetOpts, force = false) => {
  buildSheet(corrections, opts);
  return importSheet({ file: sheet, enPath: en, hiPath: hi, force });
};

/** A line of the sheet with the given key, as the export writes it, for the transform option. */
const lineOf = (lines: string[], key: string) => lines.find((l) => l.startsWith(`"${key}",`))!;

describe('export', () => {
  it('writes a UTF-8 CSV with a BOM, the five headings and CRLF line ends', () => {
    exportSheet({ file: sheet, enPath: en, hiPath: hi });
    const text = readFileSync(sheet, 'utf8');
    expect(text.startsWith('\uFEFF')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe('Key,Screen,English,Hindi,Correction');
    expect(text.endsWith('\r\n')).toBe(true);
  });

  it('writes one row per text in en.json order, with the Hindi from hi.json and an empty Correction', () => {
    exportSheet({ file: sheet, enPath: en, hiPath: hi });
    const rows = parseCsv(readFileSync(sheet, 'utf8'));
    const expected = leaves(readTree(en));
    expect(rows.length - 1).toBe(expected.length);
    const hiTree = readTree(hi);
    rows.slice(1).forEach((row, i) => {
      const [key, english] = expected[i]!;
      expect(row[0]).toBe(key);
      expect(row[2]).toBe(english);
      expect(row[3]).toBe(lookup(hiTree, key));
      expect(row[4]).toBe('');
    });
  });

  it('names where each text appears: top groups, admin sub-groups, and the general admin texts', () => {
    exportSheet({ file: sheet, enPath: en, hiPath: hi });
    const rows = parseCsv(readFileSync(sheet, 'utf8')).slice(1);
    const screen = (key: string) => rows.find((r) => r[0] === key)?.[1];
    const EXPECTED: [string, string][] = [
      ['login.signIn', 'Sign in'],
      ['counter.today', 'Today'],
      ['entry.save', 'Ticket entries'],
      ['bus.add', 'Ticket entries'],
      ['detail.void', 'Ticket entries and passes'],
      ['pass.save', 'New pass'],
      ['sync.allSynced', 'Upload status'],
      ['types.car', 'Vehicle types'],
      ['date.month1', 'Dates'],
      ['install.action', 'Install and update'],
      ['update.action', 'Install and update'],
      ['language.label', 'Language switch'],
      ['dialog.close', 'Pop-ups'],
      ['chart.showTable', 'Admin: Dashboard charts'],
      ['admin.label', 'Admin: General'],
      ['admin.dashboard.title', 'Admin: Dashboard'],
      ['admin.shift.title', 'Admin: Daily record'],
      ['admin.table.total', 'Admin: Daily record'],
      ['admin.pass.save', 'Admin: Correct pass'],
      ['admin.entry.save', 'Admin: Ticket entries'],
      ['admin.history.title', 'Admin: Change history'],
      ['admin.manage.tabBuses', 'Admin: Manage'],
      ['admin.rejected.empty', 'Admin: Rejected'],
      ['admin.password.title', 'Admin: Password'],
      ['admin.saved.bus', 'Admin: Saved messages'],
    ];
    for (const [key, name] of EXPECTED) expect(screen(key), key).toBe(name);
    expect(rows.every((r) => (r[1] ?? '').trim() !== '')).toBe(true);
  });

  it('refuses an admin sub-group that has no screen name, naming it, and writes nothing', () => {
    const tree = readTree(en);
    tree.admin = { ...(tree.admin as Tree), newthing: { text: 'Something new' } };
    writeFileSync(en, JSON.stringify(tree, null, 2) + '\n');
    expect(() => exportSheet({ file: sheet, enPath: en, hiPath: hi })).toThrow(/admin\.newthing/);
    expect(existsSync(sheet)).toBe(false);
  });

  it('refuses a group named like an object property, such as "constructor", instead of guessing a screen', () => {
    const tree = readTree(en);
    tree['constructor'] = { text: 'Some text' };
    writeFileSync(en, JSON.stringify(tree, null, 2) + '\n');
    expect(() => exportSheet({ file: sheet, enPath: en, hiPath: hi })).toThrow(/constructor/);
    expect(existsSync(sheet)).toBe(false);
  });

  it('refuses a group that has no screen name, writing nothing', () => {
    const tree = readTree(en);
    tree['mystery'] = { text: 'Some text' };
    writeFileSync(en, JSON.stringify(tree, null, 2) + '\n');
    expect(() => exportSheet({ file: sheet, enPath: en, hiPath: hi })).toThrow(/mystery/);
    expect(existsSync(sheet)).toBe(false);
  });

  it('quotes commas, quotes and line breaks so the import reads them back as typed', () => {
    const tree = readTree(en);
    tree['login'] = { ...(tree['login'] as Tree), title: 'Bus, "Stand"\nMIS' };
    writeFileSync(en, JSON.stringify(tree, null, 2) + '\n');
    exportSheet({ file: sheet, enPath: en, hiPath: hi });
    const row = parseCsv(readFileSync(sheet, 'utf8')).find((r) => r[0] === 'login.title');
    expect(row?.[2]).toBe('Bus, "Stand"\nMIS');
  });

  it('refuses to overwrite an existing sheet that has a correction filled in, and leaves it unchanged', () => {
    buildSheet({ 'login.signIn': 'परीक्षण पाठ' });
    const before = readFileSync(sheet, 'utf8');
    expect(() => exportSheet({ file: sheet, enPath: en, hiPath: hi })).toThrow(/--force|another/);
    expect(readFileSync(sheet, 'utf8')).toBe(before);
  });

  it('overwrites an existing sheet that has no correction filled in', () => {
    buildSheet({});
    expect(() => exportSheet({ file: sheet, enPath: en, hiPath: hi })).not.toThrow();
    expect(parseCsv(readFileSync(sheet, 'utf8')).find((r) => r[0] === 'login.signIn')?.[4]).toBe('');
  });

  it('overwrites a sheet with corrections when forced', () => {
    buildSheet({ 'login.signIn': 'परीक्षण पाठ' });
    exportSheet({ file: sheet, enPath: en, hiPath: hi, force: true });
    expect(parseCsv(readFileSync(sheet, 'utf8')).find((r) => r[0] === 'login.signIn')?.[4]).toBe('');
  });

  it('refuses to overwrite a file it cannot read, since it may hold corrections', () => {
    writeFileSync(sheet, Buffer.from([0x4b, 0x65, 0x79, 0xff, 0xfe, 0x00]));
    expect(() => exportSheet({ file: sheet, enPath: en, hiPath: hi })).toThrow(/--force|another/);
  });
});

describe('import: reading the sheet', () => {
  it('changes nothing, byte for byte, when no Correction is filled', () => {
    const before = hiBytes();
    const result = run();
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('accepts a sheet without BOM, with LF line ends, extra columns and headings in any order', () => {
    const header = ['Notes', 'Correction', 'Hindi', 'English', 'Screen', 'Key'];
    const enTree = readTree(en);
    const hiTree = readTree(hi);
    const lines = [header.map(q).join(',')];
    for (const [key, english] of leaves(enTree)) {
      const correction = key === 'login.signIn' ? ' नया  ' : '';
      lines.push(['x', correction, lookup(hiTree, key) ?? '', english, 'Sign in', key].map(q).join(','));
    }
    writeFileSync(sheet, lines.join('\n') + '\n');
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems).toEqual([]);
    expect(result.changes.map((c) => c.key)).toEqual(['login.signIn']);
    expect(hiValue('login.signIn')).toBe('नया');
  });

  it('reads unquoted cells that contain no commas or quotes, and applies their corrections', () => {
    const enTree = readTree(en);
    const hiTree = readTree(hi);
    const cell = (v: string) => (/[,"]/.test(v) ? q(v) : v);
    const lines = ['Key,Screen,English,Hindi,Correction'];
    for (const [key, english] of leaves(enTree)) {
      const correction = key === 'login.signIn' ? 'लॉग इन' : '';
      lines.push([key, 'Whole app', english, lookup(hiTree, key) ?? '', correction].map(cell).join(','));
    }
    writeFileSync(sheet, lines.join('\r\n') + '\r\n');
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([{ key: 'login.signIn', old: 'साइन इन करें', new: 'लॉग इन' }]);
    expect(hiValue('login.signIn')).toBe('लॉग इन');
  });

  it('reads only the rows that are present, in any order, and leaves other texts alone', () => {
    const result = run(
      { 'login.signIn': 'लॉग इन', 'counter.today': 'आज की तारीख' },
      { transform: (lines) => [lines[0]!, lineOf(lines, 'counter.today'), lineOf(lines, 'login.signIn')] },
    );
    expect(result.problems).toEqual([]);
    expect(result.changes.map((c) => c.key).sort()).toEqual(['counter.today', 'login.signIn']);
    expect(hiValue('login.signIn')).toBe('लॉग इन');
    expect(hiValue('login.signingIn')).toBe(lookup(readTree(REAL_HI), 'login.signingIn'));
  });

  it('keeps a sheet that is missing most rows working on the rows it still has', () => {
    const result = run({ 'duty.onDuty': 'ड्यूटी पर: {{name}}' }, { transform: (lines) => [lines[0]!, lineOf(lines, 'duty.onDuty')] });
    expect(result.problems).toEqual([]);
    expect(result.written).toBe(false);
  });
});

describe('import: applying corrections', () => {
  it('writes a correction trimmed, keeps key order and the two-space indent with a final newline, and changes nothing else', () => {
    const before = readTree(hi);
    const result = run({ 'login.signIn': '  परीक्षण पाठ  ' });
    expect(result.problems).toEqual([]);
    expect(result.written).toBe(true);
    expect(result.changes).toEqual([{ key: 'login.signIn', old: lookup(before, 'login.signIn'), new: 'परीक्षण पाठ' }]);
    const text = hiBytes();
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toBe(JSON.stringify({ ...readTree(hi), login: { ...(before.login as Tree), signIn: 'परीक्षण पाठ' } }, null, 2) + '\n');
    expect(Object.keys(readTree(hi))).toEqual(Object.keys(before));
    expect(Object.keys(readTree(hi).login as Tree)).toEqual(Object.keys(before.login as Tree));
  });

  it('does not write when a correction equals the Hindi already in hi.json', () => {
    const before = hiBytes();
    const result = run({ 'login.signIn': hiValue('login.signIn') });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(hiBytes()).toBe(before);
  });

  it('treats a whitespace-only Correction as no correction', () => {
    const before = hiBytes();
    const result = run({ 'login.signIn': '   ' });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(hiBytes()).toBe(before);
  });

  it('reads the BOM-less and BOM sheets alike', () => {
    const result = run({ 'login.signIn': 'परीक्षण पाठ' }, { bom: false });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('keeps a correction that holds commas and quotes intact', () => {
    const result = run({ 'login.signIn': 'परीक्षण, "अभी"' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण, "अभी"');
  });

  it('applies a correction when the placeholders are in another order', () => {
    const result = run({ 'admin.history.change': '{{to}} ← {{from}}: {{field}}' });
    expect(result.problems).toEqual([]);
    expect(hiValue('admin.history.change')).toBe('{{to}} ← {{from}}: {{field}}');
  });
});

describe('import: refusals', () => {
  it('refuses a key that English does not have, naming the row and the key', () => {
    const before = hiBytes();
    buildSheet({ 'login.signIn': 'ठीक' });
    const bad = readFileSync(sheet, 'utf8').replace('login.signIn', 'login.signOutNow');
    writeFileSync(sheet, bad);
    const refused = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(refused.problems.join('\n')).toMatch(/login\.signOutNow/);
    expect(refused.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('refuses a key that appears twice with different corrections', () => {
    buildSheet({ 'login.signIn': 'एक' });
    writeFileSync(sheet, readFileSync(sheet, 'utf8') + `${q('login.signIn')},${q('Whole app')},${q('Sign in')},${q(hiValue('login.signIn'))},${q('दो')}\r\n`);
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems.join('\n')).toMatch(/login\.signIn.*twice|twice.*login\.signIn/);
    expect(result.written).toBe(false);
  });

  it('accepts a key that appears twice with the same correction', () => {
    buildSheet({ 'login.signIn': 'एक' });
    writeFileSync(sheet, readFileSync(sheet, 'utf8') + `${q('login.signIn')},${q('Whole app')},${q('Sign in')},${q(hiValue('login.signIn'))},${q('एक')}\r\n`);
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('एक');
  });

  it('refuses a correction that drops a placeholder, naming the key', () => {
    const before = hiBytes();
    const result = run({ 'duty.onDuty': 'ड्यूटी पर: बिना नाम' });
    expect(result.problems.join('\n')).toMatch(/duty\.onDuty/);
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('refuses a correction that adds a placeholder English does not have', () => {
    const result = run({ 'login.signIn': 'साइन इन {{name}}' });
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.written).toBe(false);
  });

  it.each(['परीक्षण <b>पाठ</b>', 'परीक्षण >', 'परीक्षण <पाठ'])('refuses a correction with < or >: %s', (text) => {
    const result = run({ 'login.signIn': text });
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.written).toBe(false);
  });

  it.each([
    ['Key', 'Key'],
    ['English', 'English'],
    ['Hindi', 'Hindi'],
    ['Correction', 'Correction'],
  ])('refuses a sheet with no %s heading', (missing) => {
    const header = HEADER.filter((h) => h !== missing);
    const before = hiBytes();
    const result = run({ 'login.signIn': 'ठीक' }, { header });
    expect(result.problems.join('\n')).toMatch(new RegExp(missing, 'i'));
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('refuses a row whose Hindi differs from hi.json now, unless forced', () => {
    const before = hiBytes();
    const result = run({ 'login.signIn': 'नया' }, { hindi: { 'login.signIn': 'पुराना' } });
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.problems.join('\n')).toMatch(/out of date|differs|export/i);
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('applies the correction when forced past a stale Hindi column', () => {
    const result = run({ 'login.signIn': 'नया' }, { hindi: { 'login.signIn': 'पुराना' } }, true);
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('नया');
  });

  it('writes nothing when one row is bad, even if every other row is good', () => {
    const before = hiBytes();
    const result = run({ 'login.signIn': 'ठीक', 'login.signingIn': 'ठीक <x>' });
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('lists every problem in one run, not only the first', () => {
    const result = run({ 'login.signIn': 'a <b>', 'duty.onDuty': 'no placeholder', 'login.signingIn': 'ok>' });
    expect(result.problems.length).toBeGreaterThanOrEqual(3);
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.problems.join('\n')).toMatch(/duty\.onDuty/);
    expect(result.problems.join('\n')).toMatch(/login\.signingIn/);
  });

  it('reads a quote in the middle of an unquoted cell as text, in a tab-separated sheet too', () => {
    expect(parseCsv('login.signIn\tSign "in"\tx', '\t')).toEqual([['login.signIn', 'Sign "in"', 'x']]);
    expect(parseCsv('login.signIn,Sign "in",x')).toEqual([['login.signIn', 'Sign "in"', 'x']]);
    const result = run(
      { 'login.signIn': 'परीक्षण पाठ' },
      {
        delimiter: '\t',
        transform: (lines) => lines.map((l) => (l.startsWith('"login.signIn"') ? ['login.signIn', 'Sign "in"', 'Sign in', hiValue('login.signIn'), 'परीक्षण पाठ'].join('\t') : l)),
      },
    );
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('refuses a quoted cell with text after its closing quote', () => {
    expect(() => parseCsv('"ab"cd,x')).toThrow(/closes/);
  });
});

describe('text outside the Correction column', () => {
  it('imports the rest and warns with the row numbers of text in a column with no known heading', () => {
    const rowsSeen: number[] = [];
    const result = run(
      { 'login.signIn': 'परीक्षण पाठ', 'counter.today': 'आज की तारीख' },
      {
        transform: (lines) => {
          rowsSeen.push(lines.findIndex((l) => l.startsWith('"login.signIn",')) + 1);
          rowsSeen.push(lines.findIndex((l) => l.startsWith('"counter.today",')) + 1);
          return lines.map((l, i) => (i === 0 ? `${l},"Notes"` : l.startsWith('"login.signIn",') ? `${l},"check this"` : `${l},`));
        },
      },
    );
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toBe(`text outside the Correction column was ignored in rows ${rowsSeen[0]}`);
  });

  it('gives no warning when the extra column is empty in every row', () => {
    const result = run({ 'login.signIn': 'परीक्षण पाठ' }, { transform: (lines) => lines.map((l, i) => (i === 0 ? `${l},"Notes"` : `${l},`)) });
    expect(result.problems).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });
});

describe('damaged sheets', () => {
  it.each([false, true])('refuses a file that is not valid UTF-8 and says to save as CSV UTF-8 (force: %s)', (force) => {
    writeFileSync(sheet, Buffer.concat([Buffer.from('Key,Screen,English,Hindi,Correction\r\nlogin.signIn,Sign in,Sign in,'), Buffer.from([0xe9]), Buffer.from('\r\n')]));
    const before = hiBytes();
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi, force });
    expect(result.problems.join('\n')).toMatch(/CSV UTF-8/);
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('refuses a UTF-16 file and says to save as CSV UTF-8', () => {
    writeFileSync(sheet, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Key,Screen,English,Hindi,Correction\r\n', 'utf16le')]));
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems.join('\n')).toMatch(/CSV UTF-8/);
    expect(result.written).toBe(false);
  });

  it.each([false, true])('refuses a Hindi cell that became question marks where hi.json has Hindi, even when forced (force: %s)', (force) => {
    const before = hiBytes();
    const result = run({}, { hindi: { 'login.signIn': '???????' } }, force);
    expect(result.problems.join('\n')).toMatch(/login\.signIn.*CSV UTF-8|CSV UTF-8.*login\.signIn/);
    expect(result.problems.join('\n')).toMatch(/changes only in the Correction column/);
    expect(result.written).toBe(false);
    expect(hiBytes()).toBe(before);
  });

  it('refuses a Hindi cell with no Devanagari where hi.json has Devanagari, even when forced', () => {
    const result = run({}, { hindi: { 'login.signIn': 'Sign in' } }, true);
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.problems.join('\n')).toMatch(/CSV UTF-8/);
    expect(result.written).toBe(false);
  });

  it('refuses a Hindi cell with U+FFFD, even when forced', () => {
    const result = run({}, { hindi: { 'login.signIn': 'साइन \uFFFD इन' } }, true);
    expect(result.problems.join('\n')).toMatch(/CSV UTF-8/);
    expect(result.written).toBe(false);
  });

  it.each([
    ['question marks', 'परीक्षण ?? पाठ'],
    ['U+FFFD', 'परीक्षण \uFFFD पाठ'],
  ])('refuses a correction with %s, even when forced', (_, text) => {
    const result = run({ 'login.signIn': text }, undefined, true);
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.problems.join('\n')).toMatch(/CSV UTF-8/);
    expect(result.written).toBe(false);
  });
});

describe('blank rows', () => {
  it('skips rows whose cells are all blank, wherever they are', () => {
    const result = run(
      { 'login.signIn': 'परीक्षण पाठ' },
      { transform: (lines) => [lines[0]!, ',,,,', '   ,  ,  , ,', ...lines.slice(1), ',,,,,,'] },
    );
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('counts a blank row when it reports the row of a later problem', () => {
    const result = run({ 'language.label': 'परीक्षण <x>' }, { transform: (lines) => [lines[0]!, ',,,,', ...lines.slice(1)] });
    expect(result.problems.join('\n')).toMatch(/row 3:.*language\.label/);
  });
});

describe('spreadsheet damage in corrections', () => {
  it.each(['#NAME?', '#VALUE!', '#REF!', '#N/A', '#DIV/0!', '#NULL!', '#NUM!', '#ERROR!', '#SPILL!', '#CALC!', 'Err:509', 'Err:502', 'Err:504'])('refuses the spreadsheet error %s', (text) => {
    const result = run({ 'login.signIn': text });
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.written).toBe(false);
  });

  it('accepts text that merely mentions an error code', () => {
    const result = run({ 'login.signIn': 'परीक्षण N/A पाठ' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण N/A पाठ');
  });

  it.each([
    ["'= परीक्षण", '= परीक्षण'],
    ["'+ नई बस", '+ नई बस'],
    ["'- परीक्षण", '- परीक्षण'],
    ["'@ परीक्षण", '@ परीक्षण'],
  ])('strips the apostrophe that spreadsheets keep before %s', (typed, stored) => {
    const result = run({ 'login.signIn': typed });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe(stored);
  });
});

describe('normal forms', () => {
  it('stores a correction in NFC: a precomposed nukta letter becomes letter plus nukta', () => {
    const result = run({ 'login.signIn': 'परीक्षण \u0958 पाठ' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण \u0915\u093C पाठ');
  });

  it('counts a correction typed in precomposed form as the text hi.json already has', () => {
    const KEY_PRE = /([\u0915\u0916\u0917\u091C\u0921\u0922\u092B\u092F])\u093C/;
    const key = leaves(readTree(hi)).find(([, text]) => KEY_PRE.test(text))?.[0];
    expect(key).toBeDefined();
    const stored = hiValue(key!);
    const precomposed = stored.replace(/([\u0915\u0916\u0917\u091C\u0921\u0922\u092B\u092F])\u093C/g, (_, base: string) => {
      const map: Record<string, string> = { '\u0915': '\u0958', '\u0916': '\u0959', '\u0917': '\u095A', '\u091C': '\u095B', '\u0921': '\u095C', '\u0922': '\u095D', '\u092B': '\u095E', '\u092F': '\u095F' };
      return map[base]!;
    });
    expect(precomposed).not.toBe(stored);
    const result = run({ [key!]: precomposed });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([]);
  });

  it('does not call a Hindi cell stale when it differs only in normal form', () => {
    const KEY_PRE = /([\u0915\u0916\u0917\u091C\u0921\u0922\u092B\u092F])\u093C/;
    const key = leaves(readTree(hi)).find(([, text]) => KEY_PRE.test(text))?.[0];
    expect(key).toBeDefined();
    const precomposed = hiValue(key!).replace(/\u0915\u093C/g, '\u0958').replace(/\u091C\u093C/g, '\u095B');
    const result = run({}, { hindi: { [key!]: precomposed } });
    expect(result.problems).toEqual([]);
  });
});

describe('clean corrections', () => {
  it('turns a non-breaking space into a normal space', () => {
    const result = run({ 'login.signIn': 'परीक्षण\u00A0पाठ' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('removes zero-width spaces and byte order marks', () => {
    const result = run({ 'login.signIn': 'परीक्षण\u200B\uFEFFपाठ' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षणपाठ');
  });

  it('keeps the zero-width joiner and non-joiner that Hindi uses', () => {
    const text = 'क\u094D\u200Dष और क्\u200Cष';
    const result = run({ 'login.signIn': text });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe(text);
  });

  it.each(['परीक्षण\nपाठ', 'परीक्षण\r\nपाठ', 'परीक्षण\tपाठ'])('refuses a line break or tab inside a correction: %j', (text) => {
    const result = run({ 'login.signIn': text });
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.written).toBe(false);
  });

  it('refuses $t( in a correction', () => {
    const result = run({ 'login.signIn': 'परीक्षण $t(common.x)' });
    expect(result.problems.join('\n')).toMatch(/login\.signIn/);
    expect(result.written).toBe(false);
  });

  it.each(['ड्यूटी पर: {{name}} }', 'ड्यूटी पर: {{name}} {', 'ड्यूटी पर: {{{name}}}'])('refuses unbalanced braces: %s', (text) => {
    const result = run({ 'duty.onDuty': text });
    expect(result.problems.join('\n')).toMatch(/duty\.onDuty/);
    expect(result.written).toBe(false);
  });
});

describe('separators', () => {
  it('reads a semicolon-separated sheet', () => {
    const result = run({ 'login.signIn': 'परीक्षण पाठ' }, { delimiter: ';' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('reads a tab-separated sheet', () => {
    const result = run({ 'login.signIn': 'परीक्षण पाठ' }, { delimiter: '\t' });
    expect(result.problems).toEqual([]);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('refuses a sheet whose heading row has no separator it knows, saying to save as CSV UTF-8', () => {
    writeFileSync(sheet, 'Key Screen English Hindi Correction\r\nlogin.signIn x\r\n');
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems.join('\n')).toMatch(/CSV UTF-8/);
    expect(result.written).toBe(false);
  });
});

describe('command line', () => {
  /** The command runs on the temporary copies: the --en and --hi options point it away from the app's files. */
  const cli = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args, '--en', en, '--hi', hi], { cwd: dir, encoding: 'utf8' });

  it('exports to the file it is given', () => {
    const out = join(dir, 'out.csv');
    const res = cli(['export', out]);
    expect(res.status).toBe(0);
    expect(readFileSync(out, 'utf8').startsWith('\uFEFF')).toBe(true);
  });

  it('exits non-zero and prints the problems when the import is refused', () => {
    buildSheet({ 'login.signIn': 'a <b>' });
    const res = cli(['import', sheet]);
    expect(res.status).not.toBe(0);
    expect(res.stderr + res.stdout).toMatch(/login\.signIn/);
  });

  it('prints the count with the old and new text of each change', () => {
    buildSheet({ 'login.signIn': 'परीक्षण पाठ' });
    const res = cli(['import', sheet]);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/1 text/);
    expect(res.stdout).toContain('परीक्षण पाठ');
  });

  it('applies a stale sheet only with --force', () => {
    buildSheet({ 'login.signIn': 'परीक्षण पाठ' }, { hindi: { 'login.signIn': 'पुराना' } });
    expect(cli(['import', sheet]).status).toBe(1);
    expect(hiValue('login.signIn')).toBe(lookup(readTree(REAL_HI), 'login.signIn'));
    const forced = cli(['import', sheet, '--force']);
    expect(forced.status).toBe(0);
    expect(hiValue('login.signIn')).toBe('परीक्षण पाठ');
  });

  it('refuses to export over a sheet with corrections unless --force is given', () => {
    buildSheet({ 'login.signIn': 'परीक्षण पाठ' });
    expect(cli(['export', sheet]).status).toBe(1);
    expect(parseCsv(readFileSync(sheet, 'utf8')).find((r) => r[0] === 'login.signIn')?.[4]).toBe('परीक्षण पाठ');
    expect(cli(['export', sheet, '--force']).status).toBe(0);
  });
});
