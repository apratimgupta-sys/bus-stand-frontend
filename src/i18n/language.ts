import i18n from 'i18next';
import { create } from 'zustand';

/** The language of the app, chosen per device. Imports the i18next instance, not './index', which imports this. */
export type Language = 'hi' | 'en';

export const LANGUAGE_KEY = 'busstand.language';

const isLanguage = (value: unknown): value is Language => value === 'hi' || value === 'en';

/** The choice saved on this device, else the build's VITE_DEFAULT_LANGUAGE, else English. */
export function initialLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Storage is blocked: use the default.
  }
  const fallback: unknown = import.meta.env.VITE_DEFAULT_LANGUAGE;
  return isLanguage(fallback) ? fallback : 'en';
}

export const useLanguageStore = create<{ language: Language }>(() => ({ language: initialLanguage() }));

export async function setLanguage(next: Language): Promise<void> {
  try {
    localStorage.setItem(LANGUAGE_KEY, next);
  } catch {
    // Storage is blocked: the choice lasts for this visit only.
  }
  // Before the store: App remounts the screens on the store change, and they must read the new text.
  await i18n.changeLanguage(next);
  document.documentElement.lang = next;
  useLanguageStore.setState({ language: next });
}
