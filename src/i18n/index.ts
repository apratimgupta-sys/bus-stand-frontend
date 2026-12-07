import i18n from 'i18next';
import en from './en.json';

// Resources are bundled, so init finishes before the first screen renders.
void i18n.init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export default i18n;
