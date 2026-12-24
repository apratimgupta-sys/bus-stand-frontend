import { useId } from 'react';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Tells password managers which password belongs here. */
  autoComplete: 'current-password' | 'new-password';
  hint?: string;
}

export function PasswordField({ label, value, onChange, autoComplete, hint }: Props) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="ds-field">
      <label htmlFor={id} className="ds-label">
        {label}
      </label>
      <input
        id={id}
        className="ds-input"
        type="password"
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={hint ? hintId : undefined}
      />
      {hint && (
        <p id={hintId} className="ds-field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}
