import { t } from 'i18next';
import { useId, type Ref } from 'react';
import type { Vehicle } from '@/db/schema';
import { Icon } from './Icon';

/**
 * The registration field of New pass: suggestions under it (any type, each with its listed type),
 * then the hint or the error. The list sits above the error so a blur error cannot move a row
 * between the press and the release of a tap.
 */
export function RegField({
  value,
  onChange,
  onBlur,
  suggestions,
  typeNames,
  onPick,
  error,
  onUseAnyway,
  newVehicle,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  suggestions: Vehicle[];
  typeNames: Map<string, string>;
  onPick: (v: Vehicle) => void;
  /** The message under the field, or null. */
  error: string | null;
  /** Set when the error is the format check: shows "Use anyway". */
  onUseAnyway: (() => void) | null;
  /** No exact match: shows the "New vehicle" hint. */
  newVehicle: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const inputId = useId();
  const msgId = useId();
  return (
    <div className="ds-field">
      <label htmlFor={inputId} className="ds-label">
        {t('pass.regLabelOptional')}
      </label>
      <div className="app-search">
        <Icon name="search" size={18} />
        <input
          id={inputId}
          ref={inputRef}
          className="app-search__input"
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error !== null}
          aria-describedby={error || newVehicle ? msgId : undefined}
        />
      </div>
      {suggestions.length > 0 && (
        <div className="ds-list">
          {suggestions.map((v) => (
            <button
              key={v.id}
              type="button"
              className="ds-row app-busrow"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(v)}
            >
              <span className="ds-row__main">
                <span className="ds-row__title">{v.regNo}</span>
                <span className="ds-row__meta">{typeNames.get(v.vehicleTypeId) ?? ''}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      <div id={msgId}>
        {error && (
          <p className="ds-field__error" role="alert">
            {error}{' '}
            {onUseAnyway && (
              <button type="button" className="ds-btn ds-btn--text" onClick={onUseAnyway}>
                {t('pass.useAnyway')}
              </button>
            )}
          </p>
        )}
        {!error && newVehicle && <p className="ds-field__hint">{t('pass.newVehicle')}</p>}
      </div>
    </div>
  );
}
