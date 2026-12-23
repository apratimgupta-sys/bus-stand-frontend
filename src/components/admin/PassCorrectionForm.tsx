import { t } from 'i18next';
import { useId, useState } from 'react';
import type { FeeType } from '@/api/feesApi';
import { DialogActions, useDialogBusy, useDialogFocus } from '@/components/Dialog';
import { TypeRadios } from '@/components/TypeRadios';
import { paiseToInput } from '@/core/display';
import { amountError } from '@/core/entryInput';
import { MAX_REASON, MAX_REG_NO } from '@/core/limits';
import { formatPaise } from '@/core/money';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import type { AdminPass, AdminResult, PassChanges } from '@/repos/adminRepo';
import { useRegFormat } from './useRegCheck';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useSave } from './useSave';

export interface PassActions {
  save: (changes: PassChanges, reason: string, updatedAt: string) => Promise<AdminResult<unknown>>;
  voidIt: (reason: string, updatedAt: string) => Promise<AdminResult<unknown>>;
  /** The server accepted the change (`saved`) or the void (`voided`). */
  onDone: (what: 'saved' | 'voided') => void;
  /** Someone else changed the pass: load it again. */
  onConflict: () => void;
  /** Cancel: close without saving. */
  onCancel: () => void;
}

/**
 * Vehicle type, registration and fee of one pass, a required reason. Lives in a form dialog: its buttons
 * (Void pass, Cancel, Save correction) go to the dialog's footer.
 */
export function PassCorrectionForm({ pass, types, actions }: { pass: AdminPass; types: FeeType[]; actions: PassActions }) {
  const [typeId, setTypeId] = useState(pass.vehicleTypeId);
  // A pass saved without a registration starts empty; left empty, it stays without one.
  const original = pass.regNoSnapshot ?? '';
  const [regNo, setRegNo] = useState(original);
  // Typed in rupees; only amountError (parseRupeesToPaise) turns it into paise.
  const [fee, setFee] = useState(paiseToInput(pass.feePaise));
  const [reason, setReason] = useState('');
  const { gate, busy, error, save, retry } = useSave();
  useDialogBusy(busy);
  useDialogFocus(true); // the form came after the types loaded: the dialog was open already
  const ids = { form: useId(), reg: useId(), regErr: useId(), fee: useId(), feeErr: useId(), preview: useId(), reason: useId(), reasonHelp: useId() };

  // The pass was loaded again (after a conflict): show what the server holds now. The reason and the message stay.
  const [seen, setSeen] = useState(pass.updatedAt);
  if (seen !== pass.updatedAt) {
    setSeen(pass.updatedAt);
    setTypeId(pass.vehicleTypeId);
    setRegNo(pass.regNoSnapshot ?? '');
    setFee(paiseToInput(pass.feePaise));
  }

  const am = amountError(fee, t);
  const reg = regNo.trim();
  const regProblem = (reg.length === 0 && original !== '') || reg.length > MAX_REG_NO ? t('admin.pass.errReg', { max: MAX_REG_NO }) : null;
  const fmt = useRegFormat(regNo, original);
  const trimmed = reason.trim();
  const reasonOk = trimmed.length > 0 && trimmed.length <= MAX_REASON && !reason.includes('\u0000');

  const changes: PassChanges = {};
  if (typeId !== pass.vehicleTypeId) changes.vehicleTypeId = typeId;
  if (fmt.edited && regProblem === null && reg.length > 0 && fmt.value !== original) changes.regNo = fmt.value;
  if (am.value !== null && am.value !== pass.feePaise) changes.feePaise = am.value;
  const changed = Object.keys(changes).length > 0;
  const valuesOk = am.value !== null && am.value > 0 && regProblem === null && !fmt.blocked;
  const canSave = reasonOk && changed && valuesOk && !busy && !gate.blocked;
  const canVoid = reasonOk && !busy && !gate.blocked;

  const words = {
    conflict: t('admin.pass.conflict'),
    validation: t('admin.pass.rejected'),
    notFound: t('admin.pass.notFound'),
    onFailure: (f: string) => {
      if (f === 'conflict') actions.onConflict();
    },
  };
  const submit = () => {
    if (canSave) save(() => actions.save(changes, trimmed, pass.updatedAt), () => actions.onDone('saved'), words);
  };
  const voidIt = () => {
    if (canVoid) save(() => actions.voidIt(trimmed, pass.updatedAt), () => actions.onDone('voided'), { ...words, other: t('admin.voidFailed') });
  };

  return (
    <form
      id={ids.form}
      className="ds-stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {pass.feeDiffers && (
        <div className="ds-flags">
          <span className="ds-flag ds-flag--warn">{t('pass.feeDiffers')}</span>
        </div>
      )}
      <TypeRadios
        legend={t('admin.pass.typeLabel')}
        options={types.map((ty) => ({ id: ty.id, name: vehicleTypeLabel(ty.name) }))}
        value={typeId}
        onChange={setTypeId}
      />
      <div className="ds-field">
        <label htmlFor={ids.reg} className="ds-label">
          {t('admin.pass.regLabel')}
        </label>
        <input
          id={ids.reg}
          className="ds-input"
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={regNo}
          placeholder={original === '' ? t('pass.noNumber') : undefined}
          onChange={(e) => setRegNo(e.target.value)}
          aria-invalid={regProblem ? true : undefined}
          aria-describedby={regProblem ? ids.regErr : undefined}
        />
        {regProblem && (
          <p id={ids.regErr} className="ds-field__error" role="alert">
            {regProblem}
          </p>
        )}
        {fmt.warning}
      </div>
      <div className="ds-field">
        <label htmlFor={ids.fee} className="ds-label">
          {t('admin.pass.feeLabel')}
        </label>
        <input
          id={ids.fee}
          className="ds-input ds-input--figure"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={fee}
          onChange={(e) => setFee(e.target.value)}
          aria-invalid={am.error ? true : undefined}
          aria-describedby={am.error ? ids.feeErr : am.value !== null ? ids.preview : undefined}
        />
      </div>
      {am.value !== null && (
        <p id={ids.preview} className="ds-field__hint app-preview" data-testid="amount-preview">
          {t('entry.amountPreview', { amount: formatPaise(am.value) })}
        </p>
      )}
      {am.error && (
        <p id={ids.feeErr} className="ds-field__error" role="alert">
          {am.error}
        </p>
      )}

      <div className="ds-field">
        <label htmlFor={ids.reason} className="ds-label">
          {t('admin.pass.reasonLabel')}
        </label>
        <textarea
          id={ids.reason}
          className="ds-input ds-textarea"
          rows={3}
          maxLength={MAX_REASON}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-describedby={ids.reasonHelp}
        />
        <p id={ids.reasonHelp} className="ds-field__hint">
          {t('admin.pass.reasonHelper')}
        </p>
      </div>

      {gate.netFail && <OfflineNotice onRetry={retry} />}
      {gate.starting && <StartingNotice saving onRetry={retry} />}
      {error && (
        <p className="ds-field__error" role="alert">
          {error}
        </p>
      )}

      <DialogActions>
        <button type="button" className="ds-btn ds-btn--danger" onClick={voidIt} disabled={!canVoid}>
          {t('admin.pass.voidPass')}
        </button>
        <button type="button" className="ds-btn ds-btn--secondary" onClick={actions.onCancel} disabled={busy}>
          {t('admin.pass.cancel')}
        </button>
        <button type="submit" form={ids.form} className="ds-btn ds-btn--primary" disabled={!canSave}>
          {t('admin.pass.save')}
        </button>
      </DialogActions>
    </form>
  );
}
