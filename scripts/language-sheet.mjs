#!/usr/bin/env node
// Word-check sheet for the Hindi text.
//   node scripts/language-sheet.mjs export [file] [--force]   writes the sheet (default ./language-sheet.csv)
//   node scripts/language-sheet.mjs import <file> [--force]   reads the Correction column back into hi.json
// Save the sheet as "CSV UTF-8". Import is all or nothing: any problem refuses the whole sheet and changes no file.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EN = join(HERE, '..', 'src', 'i18n', 'en.json');
const DEFAULT_HI = join(HERE, '..', 'src', 'i18n', 'hi.json');
const DEFAULT_SHEET = 'language-sheet.csv';
const BOM = '\uFEFF';
const HEADINGS = ['Key', 'Screen', 'English', 'Hindi', 'Correction'];
const NEEDED = ['Key', 'English', 'Hindi', 'Correction'];
const DELIMITERS = [',', ';', '\t'];
const DEVANAGARI = /\p{Script=Devanagari}/u;
const PLACEHOLDER = /\{\{[^{}]*\}\}/g;
const SPREADSHEET_ERROR = /^(#(NAME\?|ERROR!|VALUE!|REF!|DIV\/0!|N\/A|NUM!|NULL!|SPILL!|CALC!)|Err:\d{3})$/;

/** The screen each top group of en.json appears on, as the counter officer and admin know it. */
export const SCREENS = {
  login: 'Sign in',
  duty: 'Duty',
  counter: 'Today',
  entry: 'Ticket entries',
  bus: 'Ticket entries',
  detail: 'Ticket entries and passes',
  pass: 'New pass',
  settings: 'Settings',
  chart: 'Admin: Dashboard charts',
  sync: 'Upload status',
  types: 'Vehicle types',
  date: 'Dates',
  install: 'Install and update',
  update: 'Install and update',
  language: 'Language switch',
  dialog: 'Pop-ups',
};

/** The screen of each admin sub-group ("admin.shift" is "shift"). Texts directly under admin are ADMIN_GENERAL. */
export const ADMIN_SCREENS = {
  dashboard: 'Admin: Dashboard',
  shift: 'Admin: Daily record',
  table: 'Admin: Daily record',
  pass: 'Admin: Correct pass',
  entry: 'Admin: Ticket entries',
  history: 'Admin: Change history',
  manage: 'Admin: Manage',
  rejected: 'Admin: Rejected',
  password: 'Admin: Password',
  adminPassword: 'Admin: Password',
  saved: 'Admin: Saved messages',
};
export const ADMIN_GENERAL = 'Admin: General';

/** The screen name of one key. An unnamed top group or admin sub-group is an error, never a guess. */
export function screenOf(key) {
  const parts = key.split('.');
  const [group, sub] = parts;
  if (group === 'admin') {
    if (parts.length === 2) return ADMIN_GENERAL;
    if (Object.hasOwn(ADMIN_SCREENS, sub)) return ADMIN_SCREENS[sub];
    throw new Error(`no screen name for the admin group "admin.${sub}" (add it to ADMIN_SCREENS)`);
  }
  if (Object.hasOwn(SCREENS, group)) return SCREENS[group];
  throw new Error(`no screen name for the group "${group}" (add it to SCREENS)`);
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** [{ key: "pass.newPass", text }] for every text of a language file, in file order. */
export function flatten(tree, prefix = '') {
  return Object.entries(tree).flatMap(([name, value]) => {
    const key = prefix + name;
    if (typeof value === 'string') return [{ key, text: value }];
    if (value && typeof value === 'object') return flatten(value, `${key}.`);
    throw new Error(`"${key}" is neither a text nor a group`);
  });
}

const valueAt = (tree, key) => {
  let node = tree;
  for (const part of key.split('.')) node = node && typeof node === 'object' ? node[part] : undefined;
  return typeof node === 'string' ? node : undefined;
};

/** Reads CSV text with the given separator: quoted cells, "" for a quote, CRLF or LF; every record is returned, blank ones too. */
export function parseCsv(text, delimiter = ',') {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; afterQuote = true; i += 1; continue; }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
      i += 1;
      continue;
    }
    if (afterQuote && c !== delimiter && c !== '\r' && c !== '\n') {
      throw new Error(`line ${rows.length + 1}: a quote closes before the end of a cell`);
    }
    if (c === delimiter) {
      row.push(field);
      field = '';
      afterQuote = false;
      i += 1;
    } else if (c === '\r' || c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      afterQuote = false;
      i += c === '\r' && src[i + 1] === '\n' ? 2 : 1;
    } else {
      field += c;
      i += 1;
    }
  }
  if (quoted) throw new Error('a quoted cell is not closed');
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Reads a sheet's text, or refuses it when it is not UTF-8 (a sheet saved as plain CSV, or as UTF-16). */
function readSheetText(file) {
  const bytes = readFileSync(file);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${file} is not valid UTF-8; save the sheet as "CSV UTF-8" and try again`);
  }
}

/** Finds the separator whose heading row has every needed heading (commas, semicolons or tabs). */
function readSheet(text) {
  let fallback = null;
  let firstError = null;
  for (const delimiter of DELIMITERS) {
    let rows;
    try {
      rows = parseCsv(text, delimiter);
    } catch (error) {
      firstError ??= error;
      continue;
    }
    const headings = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
    const missing = NEEDED.filter((h) => !headings.includes(h.toLowerCase()));
    if (missing.length === 0) return { rows, missing };
    fallback ??= { rows, missing };
  }
  if (fallback) return fallback;
  throw firstError ?? new Error('the sheet is empty');
}

/** Cleans a cell: no-break and zero-width spaces and byte order marks go, joiners stay, normal form NFC. */
export function cleanText(text) {
  return text.replace(/\u00A0/g, ' ').replace(/[\u200B\uFEFF]/g, '').trim().normalize('NFC');
}

const placeholders = (text) => [...new Set(text.match(PLACEHOLDER) ?? [])].sort().join(' ');

const csvField = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const toCsv = (rows) => rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';

/** True when the file holds a correction, or when it cannot be read to tell (then it is kept). */
function holdsCorrections(file) {
  try {
    const { rows, missing } = readSheet(readSheetText(file));
    if (missing.includes('Correction')) return true;
    const column = rows[0].findIndex((h) => h.trim().toLowerCase() === 'correction');
    return rows.slice(1).some((cells) => cleanText(cells[column] ?? '') !== '');
  } catch {
    return true;
  }
}

/** Writes the sheet: one row per text of en.json, with the Hindi now in hi.json and an empty Correction. */
export function exportSheet({ file = DEFAULT_SHEET, enPath = DEFAULT_EN, hiPath = DEFAULT_HI, force = false } = {}) {
  const en = readJson(enPath);
  const hi = readJson(hiPath);
  const rows = flatten(en).map(({ key, text }) => [key, screenOf(key), text, valueAt(hi, key) ?? '', '']);
  if (!force && existsSync(file) && holdsCorrections(file)) {
    throw new Error(`${file} already has corrections in it; export to another file name, or use --force to overwrite it`);
  }
  writeFileSync(file, BOM + toCsv([HEADINGS, ...rows]), 'utf8');
  return { rows: rows.length, file };
}

/**
 * Reads the Correction column into hi.json. Returns { problems, changes, written }.
 * Any problem refuses the whole sheet: nothing is written. Damage to the text is refused even with force.
 */
export function importSheet({ file, enPath = DEFAULT_EN, hiPath = DEFAULT_HI, force = false }) {
  const warnings = [];
  const refuse = (problems) => ({ problems, changes: [], written: false, warnings });
  let sheet;
  try {
    sheet = readSheet(readSheetText(file));
  } catch (error) {
    return refuse([`cannot read the sheet: ${error.message}`]);
  }
  const { rows, missing } = sheet;
  if (missing.length > 0) {
    return refuse(missing.map((h) => `the sheet has no "${h}" heading (save it as "CSV UTF-8", with commas, semicolons or tabs between cells)`));
  }
  const headings = rows[0].map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(NEEDED.map((h) => [h, headings.indexOf(h.toLowerCase())]));
  const known = new Set([...NEEDED.map((h) => col[h]), headings.indexOf('screen')]);
  const ignoredRows = [];

  const en = new Map(flatten(readJson(enPath)).map(({ key, text }) => [key, text]));
  const hiTree = readJson(hiPath);
  const hi = new Map(flatten(hiTree).map(({ key, text }) => [key, text]));

  const problems = [];
  const corrections = new Map();
  rows.slice(1).forEach((cells, index) => {
    const n = index + 2;
    const cell = (h) => cells[col[h]] ?? '';
    if (cells.every((c) => c.trim() === '')) return;
    if (cells.some((c, column) => !known.has(column) && c.trim() !== '')) ignoredRows.push(n);
    const key = cell('Key').trim();
    if (!en.has(key)) {
      problems.push(`row ${n}: unknown key "${key}"`);
      return;
    }
    if (!hi.has(key)) {
      problems.push(`row ${n}: "${key}" is missing from hi.json`);
      return;
    }

    const sheetHindi = cleanText(cell('Hindi'));
    const hiHindi = cleanText(hi.get(key));
    if (/\uFFFD|\?\?/.test(sheetHindi) || (DEVANAGARI.test(hiHindi) && sheetHindi !== '' && !DEVANAGARI.test(sheetHindi))) {
      problems.push(`row ${n}: the Hindi of "${key}" in the sheet is damaged (question marks or lost letters); save the sheet as "CSV UTF-8", export it again, and type changes only in the Correction column`);
    } else if (sheetHindi !== hiHindi && !force) {
      problems.push(`row ${n}: the Hindi for "${key}" differs from hi.json, so the sheet is out of date (export again, or use --force; only the Correction column is read)`);
    }

    const cleaned = cleanText(cell('Correction'));
    if (cleaned === '') return;
    const correction = cleaned.replace(/^'(?=[=+\-@])/, '');
    if (/[\r\n]/.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" has a line break`);
      return;
    }
    if (/\p{Cc}/u.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" has a tab or other control character`);
      return;
    }
    if (/\uFFFD|\?\?/.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" has question marks or a broken character; save the sheet as "CSV UTF-8" and type it again`);
      return;
    }
    if (SPREADSHEET_ERROR.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" is a spreadsheet error (${correction}); start the text with an apostrophe or format the column as Text`);
      return;
    }
    if (/\$t\(/.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" contains $t(`);
      return;
    }
    if (/[<>]/.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" contains < or >`);
      return;
    }
    if (/[{}]/.test(correction.replace(PLACEHOLDER, ''))) {
      problems.push(`row ${n}: the correction for "${key}" has braces that do not close a placeholder`);
      return;
    }
    if (placeholders(correction) !== placeholders(en.get(key))) {
      problems.push(`row ${n}: the placeholders of "${key}" differ from English (English: "${placeholders(en.get(key))}", correction: "${placeholders(correction)}")`);
      return;
    }
    const seen = corrections.get(key);
    if (seen === undefined) corrections.set(key, { value: correction, row: n });
    else if (seen.value !== correction) problems.push(`"${key}" appears twice with different corrections (rows ${seen.row} and ${n})`);
  });
  if (ignoredRows.length > 0) warnings.push(`text outside the Correction column was ignored in rows ${ignoredRows.join(', ')}`);
  if (problems.length > 0) return refuse(problems);

  const changes = [...corrections]
    .map(([key, { value }]) => ({ key, old: hi.get(key), new: value }))
    .filter((c) => c.old.normalize('NFC') !== c.new);
  if (changes.length === 0) return { problems: [], changes, written: false, warnings };

  for (const { key, new: value } of changes) {
    const parts = key.split('.');
    const last = parts.pop();
    const owner = parts.reduce((node, part) => node[part], hiTree);
    owner[last] = value;
  }
  const tmp = `${hiPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(hiTree, null, 2) + '\n', 'utf8');
  renameSync(tmp, hiPath);
  return { problems: [], changes, written: true, warnings };
}

/** Takes `--en <file>` and `--hi <file>` out of the arguments; the defaults are the app's two language files. */
function takeOptions(args) {
  const options = { enPath: DEFAULT_EN, hiPath: DEFAULT_HI, force: args.includes('--force') };
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--en' || args[i] === '--hi') options[args[i] === '--en' ? 'enPath' : 'hiPath'] = resolve(args[(i += 1)] ?? '');
    else if (args[i] !== '--force') rest.push(args[i]);
  }
  return { ...options, rest };
}

function main(argv) {
  const [command, ...tail] = argv;
  const { enPath, hiPath, force, rest: args } = takeOptions(tail);
  try {
    if (command === 'export' && args.length <= 1) {
      const file = resolve(args[0] ?? DEFAULT_SHEET);
      const { rows } = exportSheet({ file, enPath, hiPath, force });
      console.log(`Wrote ${rows} rows to ${file}`);
      return 0;
    }
    if (command === 'import' && args.length === 1) {
      const result = importSheet({ file: resolve(args[0]), enPath, hiPath, force });
      for (const warning of result.warnings) console.error(`warning: ${warning}`);
      if (result.problems.length > 0) {
        for (const problem of result.problems) console.error(`- ${problem}`);
        console.error(`Refused: ${result.problems.length} problem(s). No file was changed.`);
        return 1;
      }
      console.log(`${result.changes.length} ${result.changes.length === 1 ? 'text' : 'texts'} changed`);
      for (const { key, old, new: value } of result.changes) console.log(`${key}\n  old: ${old}\n  new: ${value}`);
      return 0;
    }
    console.error('Usage: language-sheet.mjs export [file] [--force]\n       language-sheet.mjs import <file> [--force]');
    return 2;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
