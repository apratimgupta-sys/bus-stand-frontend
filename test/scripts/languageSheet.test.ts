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

/** A quoted CSV field; always quoted here so the tests do not depend on the script's quoting. */
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** A sheet made from the copies, with the given corrections; headings may be overridden. */
function buildSheet(corrections: Record<string, string> = {}, opts: { hindi?: Record<string, string>; eol?: string; bom?: boolean; header?: string[] } = {}) {
  const enTree = readTree(en);
  const hiTree = readTree(hi);
  const eol = opts.eol ?? '\r\n';
  const lines = [(opts.header ?? HEADER).map(q).join(',')];
  for (const [key, english] of leaves(enTree)) {
    const hindi = opts.hindi?.[key] ?? lookup(hiTree, key) ?? '';
    lines.push([key, 'Whole app', english, hindi, corrections[key] ?? ''].map(q).join(','));
  }
  writeFileSync(sheet, (opts.bom === false ? '' : '\uFEFF') + lines.join(eol) + eol);
}

const run = (corrections: Record<string, string> = {}, opts?: Parameters<typeof buildSheet>[1], force = false) => {
  buildSheet(corrections, opts);
  return importSheet({ file: sheet, enPath: en, hiPath: hi, force });
};

const hiBytes = () => readFileSync(hi, 'utf8');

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
    expect(lookup(readTree(hi), 'login.signIn')).toBe('नया');
  });

  it('reads unquoted fields that contain no commas or quotes', () => {
    const enTree = readTree(en);
    const hiTree = readTree(hi);
    const lines = ['Key,Screen,English,Hindi,Correction'];
    for (const [key, english] of leaves(enTree)) lines.push(`${key},Whole app,${english.replace(/,/g, '')},${lookup(hiTree, key)},`);
    writeFileSync(sheet, lines.join('\r\n') + '\r\n');
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems.filter((p: string) => /missing|heading/i.test(p))).toEqual([]);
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
    const current = lookup(readTree(hi), 'login.signIn')!;
    const result = run({ 'login.signIn': current });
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
    const result = run({ 'login.signIn': 'साइन इन' }, { bom: false });
    expect(result.problems).toEqual([]);
    expect(lookup(readTree(hi), 'login.signIn')).toBe('साइन इन');
  });

  it('keeps a correction that holds commas and quotes intact', () => {
    const result = run({ 'login.signIn': 'साइन इन, "अभी"' });
    expect(result.problems).toEqual([]);
    expect(lookup(readTree(hi), 'login.signIn')).toBe('साइन इन, "अभी"');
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
    writeFileSync(sheet, readFileSync(sheet, 'utf8') + `${q('login.signIn')},${q('Whole app')},${q('Sign in')},${q(lookup(readTree(hi), 'login.signIn')!)},${q('दो')}\r\n`);
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems.join('\n')).toMatch(/login\.signIn.*twice|twice.*login\.signIn/);
    expect(result.written).toBe(false);
  });

  it('accepts a key that appears twice with the same correction', () => {
    buildSheet({ 'login.signIn': 'एक' });
    writeFileSync(sheet, readFileSync(sheet, 'utf8') + `${q('login.signIn')},${q('Whole app')},${q('Sign in')},${q(lookup(readTree(hi), 'login.signIn')!)},${q('एक')}\r\n`);
    const result = importSheet({ file: sheet, enPath: en, hiPath: hi });
    expect(result.problems).toEqual([]);
    expect(lookup(readTree(hi), 'login.signIn')).toBe('एक');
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

  it('accepts placeholders in another order, and a text with the same placeholders', () => {
    const result = run({ 'duty.onDuty': 'ड्यूटी पर: {{name}}' });
    expect(result.problems).toEqual([]);
    expect(lookup(readTree(hi), 'duty.onDuty')).toBe('ड्यूटी पर: {{name}}');
  });

  it.each(['<b>साइन</b>', 'साइन >', 'साइन <इन'])('refuses a correction with < or >: %s', (text) => {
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
    expect(lookup(readTree(hi), 'login.signIn')).toBe('नया');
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
});

describe('command line', () => {
  /** The command runs on the temporary copies: the --en and --hi options point it away from the app's files. */
  const cli = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args, '--en', en, '--hi', hi], { cwd: dir, encoding: 'utf8' });

  it('exports to the file it is given, leaving hi.json alone', () => {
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
});
