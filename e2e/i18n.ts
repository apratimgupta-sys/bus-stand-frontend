import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type Language = 'en' | 'hi';

const load = (language: Language) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../src/i18n/${language}.json`), 'utf8')) as object;
const texts = { en: load('en'), hi: load('hi') };

/** The app's own text for a key, so a spec can name buttons and headings in either language. */
export function translator(language: Language) {
  return (key: string, vars: Record<string, string | number> = {}): string => {
    const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], texts[language]);
    if (typeof text !== 'string') throw new Error(`No ${language} text for ${key}`);
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));
  };
}
