import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import '@/i18n';
import { LANGUAGE_KEY, setLanguage } from '@/i18n/language';

afterEach(async () => {
  cleanup();
  // Node-environment tests have no document to switch and no storage to clear.
  if (typeof document === 'undefined') return;
  await setLanguage('en');
  localStorage.removeItem(LANGUAGE_KEY);
});
