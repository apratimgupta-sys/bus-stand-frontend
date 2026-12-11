import { t } from 'i18next';
import { useState } from 'react';
import { checkReg } from '@/core/regNo';

export interface RegFormatState {
  /** The value to send: canonical for a known format, the key after Use anyway. */
  value: string;
  /** The text is edited, not the registration it started with. */
  edited: boolean;
  /** The format is unknown and not yet accepted: saving waits for "Use anyway". */
  blocked: boolean;
  /** Warning with the "Use anyway" button, or null. */
  warning: React.ReactNode;
}

/**
 * The format check of the admin registration fields, as on New pass: an unknown format shows
 * "Check the number" with "Use anyway" (editing the text resets it). The registration the form
 * started with is not checked until it is edited.
 */
export function useRegFormat(text: string, original: string, id?: string): RegFormatState {
  const [accepted, setAccepted] = useState<string | null>(null);
  const trimmed = text.trim();
  const edited = trimmed !== original;
  const check = checkReg(trimmed);
  const bad = edited && check.key !== '' && check.format === null && accepted !== text;
  return {
    value: check.format ? check.canonical : check.key !== '' ? check.key : trimmed,
    edited,
    blocked: bad,
    warning: bad ? (
      <p id={id} className="ds-field__error" role="alert">
        {t('pass.errFormat')}{' '}
        <button type="button" className="ds-btn ds-btn--text" onClick={() => setAccepted(text)}>
          {t('pass.useAnyway')}
        </button>
      </p>
    ) : null,
  };
}
