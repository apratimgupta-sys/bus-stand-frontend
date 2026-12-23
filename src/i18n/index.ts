import i18n from 'i18next';
import en from './en.json';
import hi from './hi.json';
import { initialLanguage } from './language';

const lng = initialLanguage();

// Resources are bundled, so init finishes before the first screen renders.
void i18n.init({
  resources: { en: { translation: en }, hi: { translation: hi } },
  lng,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

// Some tests run without a DOM.
if (typeof document !== 'undefined') document.documentElement.lang = lng;

export default i18n;
