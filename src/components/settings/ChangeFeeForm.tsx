import { t } from 'i18next';
import { useId, useState } from 'react';
import type { FeesApi, FeeHistoryRow, FeeType } from '@/api/feesApi';
import { Dialog, DialogActions, useDialogBusy } from '@/components/Dialog';
import { OfflineNotice } from '@/components/admin/OfflineNotice';
import { StartingNotice } from '@/components/admin/StartingNotice';
import { useSave } from '@/components/admin/useSave';
import { TypeRadios } from '@/components/TypeRadios';
import { amountError } from '@/core/entryInput';
import { MAX_REASON } from '@/core/limits';
import { formatPaise } from '@/core/money';
import { vehicleTypeLabel } from '@/i18n/vehicleType';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A dialog for a new fee for one active type from a date (today or later). The fee list gains a row; nothing is edited. */
export function ChangeFeeForm({
  api,
  types,
  today,
  officerId,
  blocked,
  onSaved,
  onCancel,
}: {
  api: FeesApi;
  types: FeeType[];
  today: string;
  /** The officer on duty, sent when the counter login makes the change. */
  officerId?: string;
  /** Offline, or the counter has no officer on duty yet. */
  blocked: boolean;
  onSaved: (row: FeeHistoryRow) => void;
  onCancel: () => void;
}) {
  const [typeId, setTypeId] = useState<string | null>(types[0]?.id ?? null);
  const [fee, setFee] = useState('');
  const [from, setFrom] = useState(today);
  const [reason, setReason] = useState('');
  const { gate, busy, error, save, retry } = useSave();
  useDialogBusy(busy);
  const ids = { form: useId(), fee: useId(), feeErr: useId(), from: useId(), fromErr: useId(), reason: useId(), preview: useId() };

  const am = amountError(fee, t);
  const feePaise = am.value !== null && am.value > 0 ? am.value : null;
  const feeProblem = am.error ?? (am.value === 0 ? t('entry.errAmountInvalid') : null);
  const dateProblem = !DATE.test(from) ? t('settings.errDate') : from < today ? t('settings.errPast') : null;
  const trimmed = reason.trim();
  const ok = typeId !== null && feePaise !== null && dateProblem === null && trimmed.length <= MAX_REASON && !reason.includes('\u0000');
  const canSave = ok && !busy && !gate.blocked && !blocked;

  function submit() {
    if (!canSave || typeId === null || feePaise === null) return;
    save(
      () => api.changeFee({ vehicleTypeId: typeId, feePaise, effectiveFrom: from, ...(trimmed ? { reason: trimmed } : {}), ...(officerId ? { officerId } : {}) }),
      onSaved,
      { validation: t('settings.rejected'), notFound: t('settings.notFound') },
    );
  }

  return (
    <Dialog form title={t('settings.changeFee')} onCancel={onCancel}>
      <form
        id={ids.form}
        className="ds-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TypeRadios legend={t('settings.typeLabel')} options={types.map((ty) => ({ id: ty.id, name: vehicleTypeLabel(ty.name) }))} value={typeId} onChange={setTypeId} />
        <div className="ds-fields-2 ds-fields-2--stack">
          <div className="ds-field">
            <label htmlFor={ids.fee} className="ds-label">
              {t('settings.feeLabel')}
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
            {feePaise !== null && !feeProblem && (
              <p id={ids.preview} className="ds-field__hint app-preview" data-testid="fee-preview">
                {t('entry.amountPreview', { amount: formatPaise(feePaise) })}
              </p>
            )}
            {feeProblem && (
              <p id={ids.feeErr} className="ds-field__error" role="alert">
                {feeProblem}
              </p>
            )}
          </div>
          <div className="ds-field">
            <label htmlFor={ids.from} className="ds-label">
              {t('settings.fromLabel')}
            </label>
            <input
              id={ids.from}
              className="ds-input"
              type="date"
              min={today}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              aria-invalid={dateProblem ? true : undefined}
              aria-describedby={dateProblem ? ids.fromErr : undefined}
            />
            {dateProblem && (
              <p id={ids.fromErr} className="ds-field__error" role="alert">
                {dateProblem}
              </p>
            )}
          </div>
        </div>
        <div className="ds-field">
          <label htmlFor={ids.reason} className="ds-label">
            {t('settings.reasonLabel')}
          </label>
          <input id={ids.reason} className="ds-input" type="text" maxLength={MAX_REASON} autoComplete="off" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>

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
            {t('settings.saveFee')}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
