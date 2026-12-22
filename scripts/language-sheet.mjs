#!/usr/bin/env node
// Word-check sheet for the Hindi text.
//   node scripts/language-sheet.mjs export [file]           writes the sheet (default ./language-sheet.csv)
//   node scripts/language-sheet.mjs import <file> [--force]  reads the Correction column back into hi.json
// Import is all or nothing: any problem refuses the whole sheet and changes no file.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EN = join(HERE, '..', 'src', 'i18n', 'en.json');
const DEFAULT_HI = join(HERE, '..', 'src', 'i18n', 'hi.json');
const DEFAULT_SHEET = 'language-sheet.csv';
const BOM = '\uFEFF';
const HEADINGS = ['Key', 'Screen', 'English', 'Hindi', 'Correction'];
const NEEDED = ['Key', 'English', 'Hindi', 'Correction'];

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

/** Reads CSV text: quoted fields, "" for a quote, CRLF or LF, optional BOM, blank lines skipped. */
export function parseCsv(text) {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i += 1; continue; }
      field += c;
      i += 1;
    } else if (c === '"') {
      quoted = true;
      i += 1;
    } else if (c === ',') {
      row.push(field);
      field = '';
      i += 1;
    } else if (c === '\r' || c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += c === '\r' && src[i + 1] === '\n' ? 2 : 1;
    } else {
      field += c;
      i += 1;
    }
  }
  if (quoted) throw new Error('a quoted field is not closed');
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const csvField = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const toCsv = (rows) => rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';

/** Writes the sheet: one row per text of en.json, with the Hindi now in hi.json and an empty Correction. */
export function exportSheet({ file = DEFAULT_SHEET, enPath = DEFAULT_EN, hiPath = DEFAULT_HI } = {}) {
  const en = readJson(enPath);
  const hi = readJson(hiPath);
  const rows = flatten(en).map(({ key, text }) => [key, screenOf(key), text, valueAt(hi, key) ?? '', '']);
  writeFileSync(file, BOM + toCsv([HEADINGS, ...rows]), 'utf8');
  return { rows: rows.length, file };
}

const placeholders = (text) => [...new Set(text.match(/\{\{.*?\}\}/g) ?? [])].sort().join(' ');

/**
 * Reads the Correction column into hi.json. Returns { problems, changes, written }.
 * Any problem refuses the whole sheet: nothing is written.
 */
export function importSheet({ file, enPath = DEFAULT_EN, hiPath = DEFAULT_HI, force = false }) {
  const refuse = (problems) => ({ problems, changes: [], written: false });
  let rows;
  try {
    rows = parseCsv(readFileSync(file, 'utf8'));
  } catch (error) {
    return refuse([`cannot read the sheet: ${error.message}`]);
  }
  const headings = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const missing = NEEDED.filter((h) => !headings.includes(h.toLowerCase()));
  if (missing.length > 0) return refuse(missing.map((h) => `the sheet has no "${h}" heading`));
  const col = Object.fromEntries(NEEDED.map((h) => [h, headings.indexOf(h.toLowerCase())]));

  const en = new Map(flatten(readJson(enPath)).map(({ key, text }) => [key, text]));
  const hiTree = readJson(hiPath);
  const hi = new Map(flatten(hiTree).map(({ key, text }) => [key, text]));

  const problems = [];
  const corrections = new Map();
  rows.slice(1).forEach((cells, index) => {
    const at = (h) => (cells[col[h]] ?? '').trim();
    const n = index + 2;
    const key = at('Key');
    if (!en.has(key)) {
      problems.push(`row ${n}: unknown key "${key}"`);
      return;
    }
    if (!hi.has(key)) {
      problems.push(`row ${n}: "${key}" is missing from hi.json`);
      return;
    }
    const sheetHindi = (cells[col.Hindi] ?? '').trim();
    if (sheetHindi !== hi.get(key).trim() && !force) {
      problems.push(`row ${n}: the Hindi for "${key}" differs from hi.json, so the sheet is out of date (export again, or use --force)`);
    }
    const correction = at('Correction');
    if (correction === '') return;
    if (/[<>]/.test(correction)) {
      problems.push(`row ${n}: the correction for "${key}" contains < or >`);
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
  if (problems.length > 0) return refuse(problems);

  const changes = [...corrections]
    .map(([key, { value }]) => ({ key, old: hi.get(key), new: value }))
    .filter((c) => c.old !== c.new);
  if (changes.length === 0) return { problems: [], changes, written: false };

  for (const { key, new: value } of changes) {
    const parts = key.split('.');
    const last = parts.pop();
    const owner = parts.reduce((node, part) => node[part], hiTree);
    owner[last] = value;
  }
  const tmp = `${hiPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(hiTree, null, 2) + '\n', 'utf8');
  renameSync(tmp, hiPath);
  return { problems: [], changes, written: true };
}

/** Takes `--en <file>` and `--hi <file>` out of the arguments; the defaults are the app's two language files. */
function takePaths(args) {
  const paths = { enPath: DEFAULT_EN, hiPath: DEFAULT_HI };
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--en' || args[i] === '--hi') paths[args[i] === '--en' ? 'enPath' : 'hiPath'] = resolve(args[(i += 1)] ?? '');
    else rest.push(args[i]);
  }
  return { ...paths, rest };
}

function main(argv) {
  const [command, ...tail] = argv;
  const { enPath, hiPath, rest: args } = takePaths(tail);
  try {
    if (command === 'export' && args.length <= 1) {
      const file = resolve(args[0] ?? DEFAULT_SHEET);
      const { rows } = exportSheet({ file, enPath, hiPath });
      console.log(`Wrote ${rows} rows to ${file}`);
      return 0;
    }
    if (command === 'import') {
      const force = args.includes('--force');
      const files = args.filter((a) => a !== '--force');
      if (files.length === 1) {
        const result = importSheet({ file: resolve(files[0]), enPath, hiPath, force });
        if (result.problems.length > 0) {
          for (const problem of result.problems) console.error(`- ${problem}`);
          console.error(`Refused: ${result.problems.length} problem(s). No file was changed.`);
          return 1;
        }
        console.log(`${result.changes.length} ${result.changes.length === 1 ? 'text' : 'texts'} changed`);
        for (const { key, old, new: value } of result.changes) console.log(`${key}\n  old: ${old}\n  new: ${value}`);
        return 0;
      }
    }
    console.error('Usage: language-sheet.mjs export [file] [--en file] [--hi file]\n       language-sheet.mjs import <file> [--force] [--en file] [--hi file]');
    return 2;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
