import { t } from 'i18next';
import { setLanguage, useLanguageStore, type Language } from '@/i18n/language';
import { SegmentedControl } from './SegmentedControl';

/**
 * हिंदी / English for this device. The two labels read the same in both languages, so anyone can find the way
 * back. Choosing remounts the screens: disable it while the screen waits for an answer it has to show.
 */
export function LanguageSwitch({ disabled }: { disabled?: boolean }) {
  const language = useLanguageStore((s) => s.language);
  return (
    <SegmentedControl<Language>
      toggle
      className="ds-seg--lang"
      label={t('language.label')}
      segments={[
        { key: 'hi', label: t('language.hindi'), lang: 'hi' },
        { key: 'en', label: t('language.english'), lang: 'en' },
      ]}
      value={language}
      onChange={(next) => void setLanguage(next)}
      disabled={disabled}
    />
  );
}
