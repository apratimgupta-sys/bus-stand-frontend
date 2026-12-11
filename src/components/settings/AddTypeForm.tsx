import { t } from 'i18next';
import { useId, useState } from 'react';
import type { CreatedType, FeesApi } from '@/api/feesApi';
import { Dialog, DialogActions, useDialogBusy } from '@/components/Dialog';
import { OfflineNotice } from '@/components/admin/OfflineNotice';
import { StartingNotice } from '@/components/admin/StartingNotice';
import { useSave } from '@/components/admin/useSave';
import { amountError } from '@/core/entryInput';
import { formatPaise } from '@/core/money';

const MAX_TYPE_NAME = 60;

/** A dialog for a new vehicle type with its first fee (effective today), so every active type always has a fee. */
export function AddTypeForm({
  api,
  officerId,
  blocked,
  onSaved,
  onCancel,
}: {
  api: FeesApi;
  officerId?: string;
  blocked: boolean;
  onSaved: (created: CreatedType) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [fee, setFee] = useState('');
  const { gate, busy, error, save, retry } = useSave();
  useDialogBusy(busy);
  const ids = { form: useId(), name: useId(), nameErr: useId(), fee: useId(), feeErr: useId(), preview: useId() };

  const trimmed = name.trim();
  const nameProblem = trimmed.length > MAX_TYPE_NAME ? t('settings.errName', { max: MAX_TYPE_NAME }) : null;
  const am = amountError(fee, t);
  const feePaise = am.value !== null && am.value > 0 ? am.value : null;
  const feeProblem = am.error ?? (am.value === 0 ? t('entry.errAmountInvalid') : null);
  const canSave = trimmed.length > 0 && !nameProblem && feePaise !== null && !busy && !gate.blocked && !blocked;

  function submit() {
    if (!canSave || feePaise === null) return;
    save(() => api.createType({ name: trimmed, feePaise, ...(officerId ? { officerId } : {}) }), onSaved, {
      conflict: t('settings.typeConflict'),
      validation: t('settings.rejected'),
    });
  }

  return (
    <Dialog form title={t('settings.addType')} onCancel={onCancel}>
      <form
        id={ids.form}
        className="ds-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="ds-field">
          <label htmlFor={ids.name} className="ds-label">
            {t('settings.nameLabel')}
          </label>
          <input
            id={ids.name}
            className="ds-input"
            type="text"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameProblem ? true : undefined}
            aria-describedby={nameProblem ? ids.nameErr : undefined}
          />
        </div>
        {nameProblem && (
          <p id={ids.nameErr} className="ds-field__error" role="alert">
            {nameProblem}
          </p>
        )}
        <div className="ds-field">
          <label htmlFor={ids.fee} className="ds-label">
            {t('settings.firstFeeLabel')}
          </label>
          <input
            id={ids.fee}
            className="ds-input ds-input--figure"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            aria-invalid={feeProblem ? true : undefined}
            aria-describedby={feeProblem ? ids.feeErr : feePaise !== null ? ids.preview : undefined}
          />
        </div>
        {feePaise !== null && !feeProblem && (
          <p id={ids.preview} className="ds-field__hint app-preview">
            {t('entry.amountPreview', { amount: formatPaise(feePaise) })}
          </p>
        )}
        {feeProblem && (
          <p id={ids.feeErr} className="ds-field__error" role="alert">
            {feeProblem}
          </p>
        )}

        {gate.netFail && <OfflineNotice onRetry={retry} />}
        {gate.starting && <StartingNotice saving onRetry={retry} />}
        {error && (
          <p className="ds-field__error" role="alert">
            {error}
          </p>
        )}
        <DialogActions>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel} disabled={busy}>
            {t('settings.cancel')}
          </button>
          <button type="submit" form={ids.form} className="ds-btn ds-btn--primary" disabled={!canSave}>
            {t('settings.addType')}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
