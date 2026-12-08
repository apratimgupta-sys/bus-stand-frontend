import { t } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { MAX_REASON } from '@/core/limits';
import { Dialog } from './Dialog';

/** Confirms a void: says what is voided (`body`), asks for the reason (needed, at most 500 characters). */
export function VoidDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  failed,
}: {
  title: string;
  body: string;
  /** The danger button, e.g. "Void entry". */
  confirmLabel: string;
  /** Resolves when the void is stored; the caller then leaves the screen. */
  onConfirm: (reason: string) => Promise<void>;
  onCancel: () => void;
  failed: boolean;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // set synchronously: a second click before re-render must not void twice
  const alive = useRef(true);
  const id = useId();
  // StrictMode runs effect, cleanup, effect: the body must set the flag back to true.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const ready = reason.trim().length > 0 && !busy;

  async function confirm() {
    if (inFlight.current || !ready) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await onConfirm(reason.trim());
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return (
    <Dialog
      title={title}
      onCancel={onCancel}
      actions={
        <>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel}>
            {t('detail.cancel')}
          </button>
          <button type="button" className="ds-btn ds-btn--danger" onClick={() => void confirm()} disabled={!ready}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="app-stack">
        <p className="app-dialog-lede">{body}</p>
        <div className="ds-field">
          <label htmlFor={id} className="ds-label">
            {t('detail.reasonLabel')}
          </label>
          <textarea
            id={id}
            className="ds-input ds-textarea"
            rows={3}
            maxLength={MAX_REASON}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        {failed && (
          <p className="ds-field__error" role="alert">
            {t('detail.actionFailed')}
          </p>
        )}
      </div>
    </Dialog>
  );
}
