import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regKey, nameKey } from '../../src/core/keys';
import { istDate } from '../../src/core/businessDate';
import { checkReg, keySpellings } from '../../src/core/regNo';

const here = dirname(fileURLToPath(import.meta.url));
const vectors = JSON.parse(readFileSync(resolve(here, '../../shared/test-vectors.json'), 'utf8')) as {
  regKey: { input: string; expected: string }[];
  nameKey: { input: string; expected: string }[];
  fromUtc: { input: string; expected: string }[];
  regSpellings: { input: string; canonical: string; format: string | null; spellings: string[] }[];
};

describe('shared vectors', () => {
  test.each(vectors.regKey)('regKey %j', ({ input, expected }) => {
    expect(regKey(input)).toBe(expected);
  });

  test.each(vectors.nameKey)('nameKey %j', ({ input, expected }) => {
    expect(nameKey(input)).toBe(expected);
  });

  test.each(vectors.fromUtc)('istDate %j', ({ input, expected }) => {
    expect(istDate(new Date(input))).toBe(expected);
  });

  // The server's Domain/RegSpellings.cs reads the same section, so the two cannot drift.
  test.each(vectors.regSpellings)('regSpellings %j', ({ input, canonical, format, spellings }) => {
    const r = checkReg(input);
    expect(r.canonical).toBe(canonical);
    expect(r.format).toBe(format);
    expect(keySpellings(input)).toEqual(spellings);
  });
});
