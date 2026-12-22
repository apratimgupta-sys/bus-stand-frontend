import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import hi from '@/i18n/hi.json';

/** The groups whose Hindi is finished. To cover the whole app, use Object.keys(en). */
const GROUPS = ['language', 'install', 'update', 'login', 'duty', 'counter', 'sync', 'entry', 'detail', 'bus', 'date', 'pass', 'settings', 'dialog', 'types'];

/** Texts that are the same in both languages on purpose. Texts of only placeholders and punctuation need no entry. */
const SAME_IN_BOTH = ['language.label', 'language.hindi', 'language.english', 'login.title', 'login.version'];

type Tree = { [key: string]: string | Tree };

/** "pass.voidTitle" -> text, for every text of a group. */
function texts(file: Tree, group: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: string | Tree | undefined, path: string) => {
    if (typeof node === 'string') out.set(path, node);
    else for (const [key, child] of Object.entries(node ?? {})) walk(child, `${path}.${key}`);
  };
  walk(file[group], group);
  return out;
}

const placeholders = (text: string) => (text.match(/\{\{.*?\}\}/g) ?? []).sort();
const hasWords = (text: string) => /\p{L}/u.test(text.replace(/\{\{.*?\}\}/g, ''));

it('has no group that English lacks', () => {
  expect(Object.keys(en)).toEqual(expect.arrayContaining(Object.keys(hi)));
});

describe.each(GROUPS)('Hindi texts of "%s"', (group) => {
  const english = texts(en, group);
  const hindi = texts(hi, group);
  /** The keys of this group whose Hindi text breaks a rule. */
  const breaking = (rule: (text: string, key: string) => boolean) => [...hindi].filter(([key, text]) => rule(text, key)).map(([key]) => key);

  it('has the same keys as English, none empty', () => {
    expect([...hindi.keys()].sort()).toEqual([...english.keys()].sort());
    expect(breaking((text) => text.trim() === '')).toEqual([]);
  });

  it('keeps every placeholder', () => {
    expect(breaking((text, key) => placeholders(text).join() !== placeholders(english.get(key) ?? '').join())).toEqual([]);
  });

  it('uses the digits 0-9', () => {
    expect(breaking((text) => /[०-९]/.test(text))).toEqual([]);
  });

  it('leaves nothing in English', () => {
    expect(breaking((text, key) => text === english.get(key) && hasWords(text) && !SAME_IN_BOTH.includes(key))).toEqual([]);
  });

  it('puts no danda straight after a value, where it reads as the digit 1', () => {
    expect(breaking((text) => /(\}\}|\d)।/.test(text))).toEqual([]);
  });
});
