import { t } from 'i18next';
import { useId, useState } from 'react';
import { Dialog, DialogActions, useDialogBusy } from '@/components/Dialog';
import { paiseToInput } from '@/core/display';
import { amountError } from '@/core/entryInput';
import { MAX_REASON } from '@/core/limits';
import { formatPaise } from '@/core/money';
import type { Deposit, ShiftRow } from '@/repos/adminRepo';
import { useAdminRepo } from '@/state/useAdmin';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useSave } from './useSave';

/**
 * A dialog to record a shift's deposit (amount, note), or correct the one that exists (amount, note and a
 * required reason). Online only. A second deposit for the shift (409) is not an error to fix here: `onConflict`
 * shows the one that exists.
 */
export function DepositForm({
  date,
  today,
  row,
  onSaved,
  onConflict,
  onCancel,
}: {
  date: string;
  today: string;
  row: ShiftRow;
  onSaved: () => void;
  onConflict: () => void;
  onCancel: () => void;
}) {
  const repo = useAdminRepo();
  const existing: Deposit | null = row.deposit;
  const [amount, setAmount] = useState(existing ? paiseToInput(existing.amountPaise) : '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [reason, setReason] = useState('');
  const { gate, busy, error, save, retry } = useSave();
  useDialogBusy(busy);
  const ids = {
    form: useId(),
    amount: useId(),
    amountErr: useId(),
    preview: useId(),
    note: useId(),
    reason: useId(),
    reasonHelp: useId(),
  };

  const am = amountError(amount, t);
  const trimmedNote = note.trim();
  const trimmedReason = reason.trim();
  const future = date > today;
  const reasonOk = existing === null || (trimmedReason.length > 0 && trimmedReason.length <= MAX_REASON && !reason.includes('\u0000'));
  const changed = existing === null || am.value !== existing.amountPaise || trimmedNote !== (existing.note ?? '');
  const canSave = am.value !== null && reasonOk && changed && !future && trimmedNote.length <= MAX_REASON && !busy && !gate.blocked;

  function submit() {
    if (!canSave || am.value === null) return;
    const withNote = trimmedNote ? { note: trimmedNote } : {};
    if (existing) {
      save(
        () =>
          repo.correctDeposit(existing.id, {
            amountPaise: am.value!,
            ...withNote,
            reason: trimmedReason,
          }),
        onSaved,
        {
          validation: t('admin.shift.rejected'),
          notFound: t('admin.shift.notFound'),
        },
      );
    } else {
      save(
        () =>
          repo.recordDeposit({
            date,
            shift: row.shift,
            amountPaise: am.value!,
            ...withNote,
          }),
        onSaved,
        {
          conflict: t('admin.shift.exists'),
          validation: t('admin.shift.rejected'),
          onFailure: (f) => {
            if (f === 'conflict') onConflict();
          },
        },
      );
    }
  }

  return (
    <Dialog form title={t(existing ? 'admin.shift.correctTitle' : 'admin.shift.recordTitle', { shift: t(`pass.${row.shift}`) })} onCancel={onCancel}>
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
          <label htmlFor={ids.amount} className="ds-label">
            {t('admin.shift.amountLabel')}
          </label>
          <input
            id={ids.amount}
            className="ds-input ds-input--figure"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={am.error ? true : undefined}
            aria-describedby={am.error ? ids.amountErr : am.value !== null ? ids.preview : undefined}
          />
        </div>
        {am.value !== null && (
          <p id={ids.preview} className="ds-field__hint app-preview" data-testid="deposit-preview">
            {t('entry.amountPreview', { amount: formatPaise(am.value) })}
          </p>
        )}
        {am.error && (
          <p id={ids.amountErr} className="ds-field__error" role="alert">
            {am.error}
          </p>
        )}
        <div className="ds-field">
          <label htmlFor={ids.note} className="ds-label">
            {t('admin.shift.noteLabel')}
          </label>
          <input id={ids.note} className="ds-input" type="text" autoComplete="off" maxLength={MAX_REASON} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {existing && (
          <div className="ds-field">
            <label htmlFor={ids.reason} className="ds-label">
              {t('admin.shift.reasonLabel')}
            </label>
            <textarea
              id={ids.reason}
              className="ds-input ds-textarea"
              rows={2}
              maxLength={MAX_REASON}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-describedby={ids.reasonHelp}
            />
            <p id={ids.reasonHelp} className="ds-field__hint">
              {t('admin.shift.reasonHelper')}
            </p>
          </div>
        )}
        {future && (
          <p className="ds-field__error" role="alert">
            {t('admin.shift.futureDate')}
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
            {t('admin.shift.cancel')}
          </button>
          <button type="submit" form={ids.form} className="ds-btn ds-btn--primary" disabled={!canSave}>
            {t('admin.shift.save')}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
